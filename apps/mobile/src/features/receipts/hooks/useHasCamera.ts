/**
 * Whether the device has a usable camera, so the receipt capture menu can hide
 * the photo-capture options on a desktop with no webcam (where "Take Photo"
 * would only open an empty camera and "Long Receipt" makes no sense).
 *
 * Native devices always have a camera. On the web we look for a video input via
 * enumerateDevices, which reports device presence (the device kinds, though not
 * their labels) without triggering a permission prompt. We default to false on
 * the web until the async check resolves, so a camera-less desktop never flashes
 * the option; the capture menu opens on a user tap, long after this settles.
 */

import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

export function useHasCamera(): boolean {
  const [hasCamera, setHasCamera] = useState(() =>
    Capacitor.isNativePlatform(),
  );

  useEffect(() => {
    // Native already resolved to true; nothing to detect.
    if (Capacitor.isNativePlatform()) return;

    const mediaDevices =
      typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices?.enumerateDevices) return; // No API: leave hidden.

    let cancelled = false;
    mediaDevices
      .enumerateDevices()
      .then((devices) => {
        if (!cancelled) {
          setHasCamera(devices.some((device) => device.kind === 'videoinput'));
        }
      })
      .catch(() => {
        // Enumeration blocked or failed: leave the camera options hidden.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return hasCamera;
}
