import { handleRequest } from "./app.js";
import type { Env } from "./kv.js";

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handleRequest(request, env),
};
