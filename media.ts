import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import exifr from "exifr";

const THUMB_SIZE = 640;
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const run = promisify(execFile);
const HEAD_BYTES = 512 * 1024;

// Loaded on demand so a CPU that sharp does not support costs thumbnails, not the whole app
const sharpModule = import("sharp").then(
  ({ default: sharp }) => {
    sharp.cache(false);
    sharp.concurrency(1);
    return sharp;
  },
  (e) => {
    console.error("Thumbnails are disabled: sharp could not be loaded", e);
    return null;
  },
);

// One thumbnail at a time keeps memory low on small servers
let queue: Promise<unknown> = Promise.resolve();
const pending = new Map<string, Promise<boolean>>();

/** Picks a representative frame from around the given second, which skips black opening frames. */
async function grabFrame(source: string, second: number): Promise<Buffer> {
  const { stdout } = await run(
    FFMPEG,
    [
      "-nostdin", "-loglevel", "error",
      "-ss", String(second), "-i", source,
      // Scale before choosing, so that only small frames are held in memory
      "-vf", `scale=${THUMB_SIZE}:${THUMB_SIZE}:force_original_aspect_ratio=increase,thumbnail=30`,
      "-frames:v", "1", "-an", "-pix_fmt", "rgb24", "-c:v", "png", "-f", "image2pipe", "pipe:1",
    ],
    { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
  );
  return stdout;
}

async function readVideoFrame(source: string): Promise<Buffer> {
  const frame = await grabFrame(source, 1);
  if (frame.length > 0) return frame;
  return grabFrame(source, 0); // shorter than a second
}

/** Creates the thumbnail unless it exists. Resolves to false if the file cannot be processed. */
export function ensureThumbnail(source: string, target: string, type: "image" | "video"): Promise<boolean> {
  if (fs.existsSync(target)) return Promise.resolve(true);

  const running = pending.get(target);
  if (running) return running;

  const job = queue.then(async () => {
    const temp = `${target}.tmp`;
    try {
      const sharp = await sharpModule;
      if (!sharp) return false;
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const input = type === "video" ? await readVideoFrame(source) : source;
      await sharp(input, { failOn: "none" })
        .rotate() // apply the camera orientation
        .resize(THUMB_SIZE, THUMB_SIZE, { fit: "outside", withoutEnlargement: true })
        .webp({ quality: 75 })
        .toFile(temp);
      await fs.promises.rename(temp, target);
      return true;
    } catch (e) {
      console.error(`Failed to create a thumbnail for ${path.basename(source)}:`, (e as Error).message);
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      return false;
    } finally {
      pending.delete(target);
    }
  });
  queue = job;
  pending.set(target, job);
  return job;
}

const isPlausible = (date: Date) =>
  !isNaN(date.getTime()) && date.getFullYear() >= 1980 && date.getTime() < Date.now() + 48 * 60 * 60 * 1000;

/**
 * When the photo or video was captured, or null if the file does not say.
 * Photos give the camera's local time without a zone ("2019-05-01T14:30:00"), videos give UTC.
 */
export async function readTakenAt(file: string, type: "image" | "video"): Promise<string | null> {
  try {
    return type === "video" ? await readVideoDate(file) : await readImageDate(file);
  } catch {
    return null; // no metadata, or a format that is not supported
  }
}

async function readImageDate(file: string): Promise<string | null> {
  // exifr leaves files open when given a path, so pass it the start of the file, where EXIF is stored
  const handle = await fs.promises.open(file, "r");
  let head: Buffer;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    head = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }

  const exif = await exifr.parse(head, { pick: ["DateTimeOriginal", "CreateDate"], reviveValues: false });
  for (const value of [exif?.DateTimeOriginal, exif?.CreateDate]) {
    const match = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(String(value ?? ""));
    if (!match) continue;
    const local = `${match[1]}-${match[2]}-${match[3]}T${match[4]}`;
    if (isPlausible(new Date(local))) return local;
  }
  return null;
}

/** Reads the creation time from the moov/mvhd box of MP4 and MOV files. */
async function readVideoDate(file: string): Promise<string | null> {
  const handle = await fs.promises.open(file, "r");
  try {
    let end = (await handle.stat()).size;
    let offset = 0;
    const buffer = Buffer.alloc(32);

    while (offset + 8 <= end) {
      const { bytesRead } = await handle.read(buffer, 0, 32, offset);
      if (bytesRead < 8) return null;

      let size = buffer.readUInt32BE(0);
      let header = 8;
      const box = buffer.toString("latin1", 4, 8);
      if (size === 1 && bytesRead >= 16) {
        size = Number(buffer.readBigUInt64BE(8));
        header = 16;
      } else if (size === 0) {
        size = end - offset; // the box runs to the end of the file
      }
      if (size < header) return null;

      if (box === "moov") {
        end = Math.min(end, offset + size);
        offset += header; // look inside
        continue;
      }
      if (box === "mvhd") {
        const version = buffer[header];
        const seconds = version === 1 ? Number(buffer.readBigUInt64BE(header + 4)) : buffer.readUInt32BE(header + 4);
        // Seconds since 1904-01-01; 0 means unknown
        const date = new Date(seconds * 1000 + Date.UTC(1904, 0, 1));
        return seconds > 0 && isPlausible(date) ? date.toISOString() : null;
      }
      offset += size;
    }
    return null;
  } finally {
    await handle.close();
  }
}
