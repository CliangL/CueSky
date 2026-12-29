import React from "react";
import { CloudDownload } from "lucide-react";

export function WallpaperUpdate({ visible, onOpen }) {
  if (!visible) return null;
  return (
    <button
      type="button"
      className="pill wallpaperUpdate"
      aria-label="有新壁纸可供下载"
      onClick={onOpen}
    >
      <CloudDownload size={20} strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}
