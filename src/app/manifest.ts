import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cozy Tavern",
    short_name: "Cozy Tavern",
    start_url: "/",
    display: "standalone",
    background_color: "#233856",
    theme_color: "#233856",
    icons: [
      { src: "/inn-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/inn-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/inn-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
