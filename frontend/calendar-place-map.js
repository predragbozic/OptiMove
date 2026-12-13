export function calendarPlaceCoordinates({ latitude, longitude }) {
  const lat = String(latitude ?? "").trim(), lon = String(longitude ?? "").trim();
  if (!lat && !lon) return { latitude: null, longitude: null };
  if (!lat || !lon || !/^-?\d+(\.\d+)?$/.test(lat) || !/^-?\d+(\.\d+)?$/.test(lon)
      || Math.abs(Number(lat)) > 90 || Math.abs(Number(lon)) > 180) return null;
  return { latitude: Number(lat), longitude: Number(lon) };
}

export function calendarMapPin(center, x, y) {
  if (!center || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  const world = 512 * 2 ** 16;
  const radians = center.latitude * Math.PI / 180;
  const mercator = (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2;
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (mercator + (y - 0.5) * 270 / world)))) * 180 / Math.PI;
  const longitude = ((center.longitude + (x - 0.5) * 420 / world * 360 + 540) % 360) - 180;
  return { latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)) };
}
