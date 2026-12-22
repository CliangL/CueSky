// Local preferences may outlive a public delivery. Use only current public
// metadata for installed photos and leave visitor-uploaded blob URLs intact.
export function publicConfig(saved, catalog) {
  const config = { ...saved, ...catalog };
  if (
    typeof config.wall === "string" &&
    config.wall.startsWith("/api/files/")
  ) {
    const current = catalog.wallpapers.find((w) => w.wall === config.wall);
    if (current) {
      config.wallSky = current.wallSky;
      config.wallSize = current.wallSize;
    } else {
      delete config.wall;
      delete config.wallSky;
      delete config.wallSize;
    }
  }
  return config;
}
