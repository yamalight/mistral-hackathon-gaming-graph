import { serve } from "bun";
import index from "./index.html";

const server = serve({
  routes: {
    "/*": index,

    "/data/enriched.ttl": async () => {
      const file = Bun.file("data/kg/enriched.ttl");
      return new Response(file, {
        headers: { "Content-Type": "text/turtle; charset=utf-8" },
      });
    },
  },

  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});

console.log(`Server running at ${server.url}`);
