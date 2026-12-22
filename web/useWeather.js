import { useCallback, useSyncExternalStore } from "react";
import { api } from "./lib";
import { weatherKey, weatherStore } from "./weatherStore";

const observations = weatherStore(
  (key) =>
    api("weather?" + key, undefined, "GET", AbortSignal.timeout?.(12000)),
  document,
);
export function useWeather(lat, lon) {
  const key = weatherKey(lat, lon);
  const subscribe = useCallback(
    (notify) => observations.subscribe(key, notify),
    [key],
  );
  return useSyncExternalStore(subscribe, () => observations.state(key));
}
export function retryWeather({ lat, lon }) {
  return observations.retry(weatherKey(lat, lon));
}
