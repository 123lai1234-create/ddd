import handler from "../[...catchall].mjs";

export default async function status(req, res) {
  return handler(req, res);
}
