import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { createHash, timingSafeEqual } from "crypto";
import { v4 as uuidv4 } from "uuid";
import { fileURLToPath } from "url";
import { ensureThumbnail, readTakenAt } from "./media.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STORAGE_DIR = path.join(process.cwd(), "storage");
const CONFIG_FILE = path.join(STORAGE_DIR, "config.json");
const DATA_FILE = path.join(STORAGE_DIR, "data.json");
const THUMBS_DIR = path.join(STORAGE_DIR, "thumbs"); // can be deleted at any time; rebuilt on demand

// Local-only by default. Login is required only when APP_PASSWORD is set.
const BIND_HOST = process.env.BIND_HOST || "127.0.0.1";
const APP_USER = process.env.APP_USER || "admin";
const APP_PASSWORD = process.env.APP_PASSWORD || "";

if (!["127.0.0.1", "::1", "localhost"].includes(BIND_HOST) && !APP_PASSWORD) {
  console.warn("No APP_PASSWORD set: anyone on the network can view, change and delete photos.");
}

const sha256 = (value: string) => createHash("sha256").update(value).digest();
const EXPECTED_CREDENTIALS = sha256(`${APP_USER}:${APP_PASSWORD}`);

// Ensure storage directory exists
if (!fs.existsSync(STORAGE_DIR)) {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

// Load or initialize config
let config = {
  uploadsDir: process.env.UPLOADS_PATH 
    ? path.resolve(process.env.UPLOADS_PATH) 
    : path.join(STORAGE_DIR, "uploads")
};

if (fs.existsSync(CONFIG_FILE)) {
  try {
    const savedConfig = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8"));
    config = { ...config, ...savedConfig };
  } catch (e) {
    console.error("Failed to parse config.json", e);
  }
} else {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

// UPLOADS_PATH always wins over a directory saved from the settings screen
if (process.env.UPLOADS_PATH) {
  config.uploadsDir = path.resolve(process.env.UPLOADS_PATH);
}

// Ensure directories and files exist
if (!fs.existsSync(config.uploadsDir)) {
  fs.mkdirSync(config.uploadsDir, { recursive: true });
}
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, JSON.stringify({ photos: [], albums: [] }));
}

interface Photo {
  id: string;
  filename: string;
  originalName: string;
  tags: string[];
  uploadDate: string;
  type?: "image" | "video";
  albumIds?: string[];
  hash?: string; // SHA-256 of the file; missing when not read yet
  takenAt?: string | null; // capture date; null when the file has none, missing when not read yet
  deletedAt?: string | null; // set while the photo is in the trash
}

interface Album {
  id: string;
  name: string;
  createdAt: string;
}

interface Data {
  photos: Photo[];
  albums: Album[];
}

const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 4096;

// Uploads in progress carry this suffix so a folder scan does not import half a file
const PARTIAL_SUFFIX = ".part";

const readData = (): Data => JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
const writeData = (data: Data) => fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));

/** Passes errors from async routes to Express, which would otherwise crash the server */
const asyncRoute = (handler: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
  (req, res, next) => { handler(req, res).catch(next); };

const thumbPath = (photo: Photo) => path.join(THUMBS_DIR, `${photo.id}.webp`);

/** Folders became albums, so that a photo can be in several. Runs once and keeps a copy of the old data. */
function migrateFoldersToAlbums() {
  const data = readData() as any;
  if (data.albums) return;
  fs.copyFileSync(DATA_FILE, path.join(STORAGE_DIR, "data.before-albums.json"));

  const { folders = [], photos, ...rest } = data;
  writeData({
    ...rest,
    albums: folders,
    photos: photos.map(({ folderId, ...photo }: any) => ({ ...photo, albumIds: folderId ? [folderId] : [] })),
  });
  console.log(`[PhotoSync] Converted ${folders.length} folder(s) to albums`);
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

let readingDetails = false;

/** Reads capture dates and hashes for photos added before these existed, or by a folder scan. */
async function readMissingDetails() {
  if (readingDetails) return;
  readingDetails = true;
  try {
    const skipped = new Set<string>(); // files that cannot be read right now, e.g. an unmounted disk
    while (true) {
      const batch = readData().photos
        .filter((photo) => (photo.takenAt === undefined || !photo.hash) && !skipped.has(photo.id))
        .slice(0, 25);
      if (batch.length === 0) break;

      const details = new Map<string, Pick<Photo, "takenAt" | "hash">>();
      for (const photo of batch) {
        const file = path.join(config.uploadsDir, photo.filename);
        try {
          const hash = await hashFile(file);
          const takenAt = photo.takenAt === undefined ? await readTakenAt(file, photo.type || "image") : photo.takenAt;
          details.set(photo.id, { hash, takenAt });
        } catch {
          skipped.add(photo.id);
        }
      }

      // Read again: requests may have changed the data in the meantime
      const data = readData();
      for (const photo of data.photos) Object.assign(photo, details.get(photo.id));
      writeData(data);
    }
  } catch (e) {
    console.error("Failed to read photo details", e);
  } finally {
    readingDetails = false;
  }
}

/** Permanently removes the trashed photos that match, with their files. Returns how many were removed. */
function purgeTrash(matches: (photo: Photo) => boolean): number {
  const data = readData();
  const remaining = data.photos.filter((photo) => {
    if (!photo.deletedAt || !matches(photo)) return true;
    try {
      fs.rmSync(path.join(config.uploadsDir, photo.filename), { force: true });
      fs.rmSync(thumbPath(photo), { force: true });
      return false;
    } catch (e) {
      // Keep the record, otherwise the next scan would import the file again
      console.error(`Failed to delete file ${photo.filename}`, e);
      return true;
    }
  });

  const removed = data.photos.length - remaining.length;
  if (removed > 0) writeData({ ...data, photos: remaining });
  return removed;
}

function purgeExpiredTrash() {
  try {
    const cutoff = Date.now() - TRASH_DAYS * DAY_MS;
    const removed = purgeTrash((photo) => new Date(photo.deletedAt!).getTime() < cutoff);
    if (removed > 0) console.log(`[PhotoSync] Removed ${removed} expired item(s) from the trash`);
  } catch (e) {
    console.error("Failed to clean up the trash", e);
  }
}

/** Removes partial uploads left behind if the server stopped mid-upload. Run only at startup. */
function removePartialUploads() {
  try {
    for (const file of fs.readdirSync(config.uploadsDir)) {
      if (/^\d+-[0-9a-f-]{36}-.*\.part$/.test(file)) {
        fs.rmSync(path.join(config.uploadsDir, file), { force: true });
      }
    }
  } catch (e) {
    console.error("Failed to remove partial uploads", e);
  }
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, config.uploadsDir);
  },
  filename: (req, file, cb) => {
    // The UUID keeps simultaneous uploads with the same name from overwriting each other
    const sanitizedName = file.originalname.replace(/[^a-z0-9.]/gi, "_").toLowerCase().slice(-100);
    const filename = `${Date.now()}-${uuidv4()}-${sanitizedName}${PARTIAL_SUFFIX}`;
    const partialPath = path.join(config.uploadsDir, filename);
    req.once("close", () => {
      // The client disconnected mid-upload
      if (!req.complete) fs.rm(partialPath, { force: true }, () => {});
    });
    cb(null, filename);
  },
});

const upload = multer({ 
  storage,
  limits: {
    fileSize: MAX_UPLOAD_MB * 1024 * 1024
  }
});

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Unauthenticated so container health checks can reach it
  app.get("/healthz", (req, res) => {
    res.send("ok");
  });

  if (APP_PASSWORD) {
    app.use((req, res, next) => {
      const [scheme, encoded] = (req.headers.authorization || "").split(" ");
      if (scheme.toLowerCase() === "basic" && encoded) {
        const credentials = Buffer.from(encoded, "base64").toString("utf-8");
        if (timingSafeEqual(sha256(credentials), EXPECTED_CREDENTIALS)) return next();
      }
      res.set("WWW-Authenticate", 'Basic realm="MediaSync", charset="UTF-8"');
      res.status(401).send("Authentication required");
    });
  }

  app.use(express.json());

  // API Routes
  app.get("/api/config", (req, res) => {
    res.json({ uploadsDir: config.uploadsDir });
  });

  app.post("/api/config/uploads-dir", (req, res) => {
    if (process.env.UPLOADS_PATH) {
      return res.status(400).json({ error: "The uploads directory is fixed by the UPLOADS_PATH setting" });
    }

    const { uploadsDir } = req.body;
    if (!uploadsDir || typeof uploadsDir !== "string") {
      return res.status(400).json({ error: "Invalid uploads directory" });
    }

    const absolutePath = path.isAbsolute(uploadsDir) 
      ? uploadsDir 
      : path.resolve(process.cwd(), uploadsDir);

    try {
      if (!fs.existsSync(absolutePath)) {
        fs.mkdirSync(absolutePath, { recursive: true });
      }
      
      config.uploadsDir = absolutePath;
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
      
      res.json({ success: true, uploadsDir: config.uploadsDir });
    } catch (error) {
      console.error("Failed to update uploads directory:", error);
      res.status(500).json({ error: "Failed to update uploads directory" });
    }
  });

  app.post("/api/scan", async (req, res) => {
    try {
      const { albumId } = req.body;
      if (!fs.existsSync(config.uploadsDir)) {
        return res.status(400).json({ 
          error: `Uploads directory does not exist: ${config.uploadsDir}. Please check your settings.` 
        });
      }

      const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
      const existingFilenames = new Set(data.photos.map(p => p.filename));
      const files = fs.readdirSync(config.uploadsDir);
      
      const newPhotos: Photo[] = [];
      const imageExtensions = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg"];
      const videoExtensions = [".mp4", ".mov", ".webm", ".avi", ".mkv"];

      for (const file of files) {
        if (existingFilenames.has(file)) continue;

        const ext = path.extname(file).toLowerCase();
        const isImage = imageExtensions.includes(ext);
        const isVideo = videoExtensions.includes(ext);

        if (isImage || isVideo) {
          const stats = fs.statSync(path.join(config.uploadsDir, file));
          if (stats.isFile()) {
            newPhotos.push({
              id: uuidv4(),
              filename: file,
              originalName: file,
              tags: ["imported"],
              uploadDate: stats.mtime.toISOString(),
              type: isVideo ? "video" : "image",
              albumIds: albumId ? [albumId] : []
            });
          }
        }
      }

      if (newPhotos.length > 0) {
        data.photos.push(...newPhotos);
        fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
        await readMissingDetails();
      }

      res.json({ 
        success: true, 
        count: newPhotos.length, 
        photos: newPhotos,
        scannedDir: config.uploadsDir
      });
    } catch (error) {
      console.error("Failed to scan directory:", error);
      res.status(500).json({ error: "Failed to scan directory. Ensure the server has access to the configured path." });
    }
  });

  app.get("/api/photos", (req, res) => {
    const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    res.json(data.photos.filter((photo) => !photo.deletedAt));
  });

  app.get("/api/trash", (req, res) => {
    const photos = readData().photos
      .filter((photo) => photo.deletedAt)
      .sort((a, b) => b.deletedAt!.localeCompare(a.deletedAt!));
    res.json({ photos, retentionDays: TRASH_DAYS });
  });

  app.post("/api/trash/restore", (req, res) => {
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ error: "IDs must be an array" });

    const data = readData();
    let restoredCount = 0;
    for (const photo of data.photos) {
      if (photo.deletedAt && ids.includes(photo.id)) {
        delete photo.deletedAt;
        restoredCount++;
      }
    }
    writeData(data);
    res.json({ success: true, restoredCount });
  });

  app.post("/api/trash/delete", (req, res) => {
    const { ids } = req.body;
    if (!Array.isArray(ids)) return res.status(400).json({ error: "IDs must be an array" });
    res.json({ success: true, deletedCount: purgeTrash((photo) => ids.includes(photo.id)) });
  });

  app.get("/api/albums", (req, res) => {
    res.json(readData().albums);
  });

  app.post("/api/albums", (req, res) => {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: "Album name is required" });

    const data = readData();
    const album: Album = { id: uuidv4(), name, createdAt: new Date().toISOString() };
    data.albums.push(album);
    writeData(data);
    res.json(album);
  });

  app.patch("/api/albums/:id", (req, res) => {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: "Album name is required" });

    const data = readData();
    const album = data.albums.find((a) => a.id === req.params.id);
    if (!album) return res.status(404).json({ error: "Album not found" });

    album.name = name;
    writeData(data);
    res.json(album);
  });

  // Deletes only the album; its photos stay in the gallery
  app.delete("/api/albums/:id", (req, res) => {
    const { id } = req.params;
    const data = readData();
    data.albums = data.albums.filter((a) => a.id !== id);
    for (const photo of data.photos) photo.albumIds = photo.albumIds?.filter((a) => a !== id);
    writeData(data);
    res.json({ success: true });
  });

  // Adds photos to the album, or removes them when include is false
  app.post("/api/albums/:id/photos", (req, res) => {
    const { id } = req.params;
    const { ids, include } = req.body;
    if (!Array.isArray(ids) || typeof include !== "boolean") {
      return res.status(400).json({ error: "Expected ids and include" });
    }

    const data = readData();
    if (!data.albums.some((a) => a.id === id)) return res.status(404).json({ error: "Album not found" });
    for (const photo of data.photos) {
      if (!ids.includes(photo.id)) continue;
      const others = (photo.albumIds || []).filter((a) => a !== id);
      photo.albumIds = include ? [...others, id] : others;
    }
    writeData(data);
    res.json({ success: true });
  });

  app.post("/api/upload", upload.single("photo"), asyncRoute(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    // The file keeps its partial name until it is recorded, so that a scan cannot import it first
    const partialPath = req.file.path;
    const type = req.file.mimetype.startsWith("video/") ? "video" : "image";
    const hash = await hashFile(partialPath);
    const takenAt = await readTakenAt(partialPath, type);
    const { albumId } = req.body;

    const data = readData();
    const existing = data.photos.find(
      (photo) => photo.hash === hash && fs.existsSync(path.join(config.uploadsDir, photo.filename)),
    );
    if (existing) {
      // Uploading a photo that is in the trash brings it back
      const restored = Boolean(existing.deletedAt);
      delete existing.deletedAt;
      if (albumId && !existing.albumIds?.includes(albumId)) {
        existing.albumIds = [...(existing.albumIds || []), albumId];
      }
      writeData(data);
      fs.rmSync(partialPath, { force: true });
      return res.json({ ...existing, duplicate: true, restored });
    }

    const filename = req.file.filename.slice(0, -PARTIAL_SUFFIX.length);
    const filePath = path.join(req.file.destination, filename);
    fs.renameSync(partialPath, filePath);

    const newPhoto: Photo = {
      id: uuidv4(),
      filename,
      originalName: req.file.originalname,
      tags: [],
      uploadDate: new Date().toISOString(),
      type,
      albumIds: albumId ? [albumId] : [],
      takenAt,
      hash,
    };

    data.photos.push(newPhoto);
    writeData(data);

    console.log(`[PhotoSync] Saved: ${newPhoto.originalName} -> ${filePath}`);

    res.json(newPhoto);
    ensureThumbnail(filePath, thumbPath(newPhoto), type);
  }));

  app.patch("/api/photos/:id/tags", (req, res) => {
    const { id } = req.params;
    const { tags } = req.body;

    if (!Array.isArray(tags)) {
      return res.status(400).json({ error: "Tags must be an array" });
    }

    const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    const photoIndex = data.photos.findIndex((p) => p.id === id);

    if (photoIndex === -1) {
      return res.status(404).json({ error: "Photo not found" });
    }

    data.photos[photoIndex].tags = tags;
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));

    res.json(data.photos[photoIndex]);
  });

  app.patch("/api/photos/:id/rename", (req, res) => {
    const { id } = req.params;
    const { newName } = req.body;

    if (!newName) {
      return res.status(400).json({ error: "New name is required" });
    }

    const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    const photoIndex = data.photos.findIndex((p) => p.id === id);

    if (photoIndex === -1) {
      return res.status(404).json({ error: "Photo not found" });
    }

    data.photos[photoIndex].originalName = newName;
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));

    res.json(data.photos[photoIndex]);
  });

  app.delete("/api/photos/:id", (req, res) => {
    const { id } = req.params;
    const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    const photoIndex = data.photos.findIndex((p) => p.id === id);

    if (photoIndex === -1) {
      return res.status(404).json({ error: "Photo not found" });
    }

    // Moves to the trash; the file stays on disk until the trash is emptied or expires
    data.photos[photoIndex].deletedAt = new Date().toISOString();
    writeData(data);

    res.json({ success: true });
  });

  app.post("/api/photos/batch-delete", (req, res) => {
    const { ids } = req.body;
    if (!Array.isArray(ids)) {
      return res.status(400).json({ error: "IDs must be an array" });
    }

    const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    const deletedAt = new Date().toISOString();
    let deletedCount = 0;

    for (const photo of data.photos) {
      if (!photo.deletedAt && ids.includes(photo.id)) {
        photo.deletedAt = deletedAt;
        deletedCount++;
      }
    }
    writeData(data);

    res.json({ success: true, deletedCount });
  });

  app.post("/api/photos/batch-tags", (req, res) => {
    const { ids, tags } = req.body;
    if (!Array.isArray(ids) || !Array.isArray(tags)) {
      return res.status(400).json({ error: "IDs and tags must be arrays" });
    }

    const data: Data = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
    let updatedCount = 0;

    data.photos = data.photos.map(photo => {
      if (ids.includes(photo.id)) {
        const newTags = Array.from(new Set([...photo.tags, ...tags]));
        updatedCount++;
        return { ...photo, tags: newTags };
      }
      return photo;
    });

    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
    res.json({ success: true, updatedCount });
  });

  app.get("/thumbs/:id", asyncRoute(async (req, res) => {
    const photo = readData().photos.find((p) => p.id === req.params.id);
    if (!photo) return res.status(404).end();

    const target = thumbPath(photo);
    // Early records have no type
    const type = photo.type || (/\.(mp4|mov|webm)$/i.test(photo.filename) ? "video" : "image");
    if (await ensureThumbnail(path.join(config.uploadsDir, photo.filename), target, type)) {
      res.sendFile(target, { maxAge: "30d", immutable: true });
    } else if (type === "video") {
      res.status(404).end(); // the gallery falls back to a video preview
    } else {
      res.redirect(`/uploads/${encodeURIComponent(photo.filename)}`);
    }
  }));

  // Serve uploaded files
  app.use("/uploads", (req, res, next) => {
    express.static(config.uploadsDir)(req, res, next);
  });

  // Global error handler for multer and other errors
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error("[Server Error]:", err);
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: `File is larger than the ${MAX_UPLOAD_MB} MB limit` });
      }
      return res.status(400).json({ error: `Upload error: ${err.message}` });
    }
    res.status(500).json({ error: "Internal server error during upload" });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  migrateFoldersToAlbums();
  removePartialUploads();
  purgeExpiredTrash();
  setInterval(purgeExpiredTrash, DAY_MS);

  const server = app.listen(PORT, BIND_HOST, () => {
    console.log(`Server running on http://${BIND_HOST}:${PORT}`);
    readMissingDetails();
  });
  // Node's default of 5 minutes would cut off large videos on slow Wi-Fi
  server.requestTimeout = 2 * 60 * 60 * 1000;
}

startServer();
