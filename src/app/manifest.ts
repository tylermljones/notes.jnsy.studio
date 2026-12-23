import type { MetadataRoute } from "next";

// Splash is the page's paper colour; the title bar is the blue of the icon and the site bar.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Creative journal, jnsy",
    short_name: "Journal",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f3ef",
    theme_color: "#2a3be8",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
