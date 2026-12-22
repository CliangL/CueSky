// The immutable volumes ship in one lazy Vite chunk, not as external URLs.
import body from "./shape.bin?url&inline";
import detail from "./shape_detail.bin?url&inline";
import field from "./local_weather.png?inline";
function unpack(url, n) {
  const str = atob(url.slice(url.indexOf(",") + 1));
  if (str.length !== n ** 3) throw Error("Invalid cloud volume");
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
  return bytes;
}
export async function decodeClouds() {
  const weather = new Image();
  weather.src = field;
  await weather.decode();
  return { weather, body: unpack(body, 128), detail: unpack(detail, 32) };
}
