import type { MetadataRoute } from "next";

// The icon art is dark, so the splash and title bar match it.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Creative journal, jnsy",
    short_name: "Journal",
    start_url: "/",
    display: "standalone",
    background_color: "#121110",
    theme_color: "#121110",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
