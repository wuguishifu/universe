type AlbumRequest = {
  /** The grid they're selected in (`viewed-list`). */
  listName: string;
  /** The album they're in, to take them out of it. */
  fromAlbumId?: string;
  itemIds: string[];
  title: string;
  body: string;
  /** Called once they're in the album, or as many as could be. */
  onDone: () => void;
};

// For the sheet about to open: hundreds of items, and a callback, are no good as route params.
let requested: AlbumRequest | undefined;

/** Before opening a sheet that asks which album to put items in (`AlbumPickerSheet`). */
export function setAlbumRequest(request: AlbumRequest) {
  requested = request;
}

/** What the grid's sheet was opened for, or nothing when it was opened some other way (a link). */
export function getAlbumRequest(listName: string) {
  return requested?.listName === listName ? requested : undefined;
}

/** Once the sheet has it, so one opened some other way later doesn't get it too. */
export function clearAlbumRequest() {
  requested = undefined;
}
