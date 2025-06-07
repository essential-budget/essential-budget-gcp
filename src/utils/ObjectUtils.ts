// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const removeUndefined = (obj: any): void => {
  Object.keys(obj).forEach((key) => {
    if (obj[key] === undefined) {
      delete obj[key];
    }
  });
};
