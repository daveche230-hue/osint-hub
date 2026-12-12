import { handleTool } from "../../../lib/toolapi.js";

export const onRequestPost = ({ request, env }) => handleTool("nick", request, env);
