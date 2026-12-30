import { Photo } from "./App";

/** When the photo was taken, or when it was added if the file does not say. */
export const photoDate = (photo: Photo) => new Date(photo.takenAt || photo.uploadDate);

export const monthKey = (photo: Photo) => {
  const date = photoDate(photo);
  return `${date.getFullYear()}-${date.getMonth()}`;
};

export const monthLabel = (photo: Photo) =>
  photoDate(photo).toLocaleDateString(undefined, { month: "long", year: "numeric" });
