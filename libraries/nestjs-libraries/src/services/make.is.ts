export const makeId = (length: number) => {
  let text = '';
  const possible =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

  for (let i = 0; i < length; i += 1) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
};

// What the texts of a deleted account are overwritten with, never made from
// the old value: it can't be found by it
export const makeDeleted = () => `deleted_${makeId(20)}`;

// The dates of a deleted account, also marks the rows that were overwritten
export const DELETED_DATE = new Date(0);
