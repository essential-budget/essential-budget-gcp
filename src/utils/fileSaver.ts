import { Filesystem, Directory } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import { saveAs } from 'file-saver';
import { useIonToast } from '@ionic/react';

let toastHandler: ((message: string, color?: string) => void) | null = null;

export function setToastHandler(handler: (message: string, color?: string) => void) {
  toastHandler = handler;
}

async function showToast(message: string, color: string = 'success') {
  if (toastHandler) {
    toastHandler(message, color);
  }
}

export async function saveFile(
  data: Blob | ArrayBuffer,
  fileName: string,
  mimeType: string
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await saveFileToMobile(data, fileName, mimeType);
  } else {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
    saveAs(blob, fileName);
  }
}

async function saveFileToMobile(
  data: Blob | ArrayBuffer,
  fileName: string,
  mimeType: string
): Promise<void> {
  try {
    let base64Data: string;
    if (data instanceof Blob) {
      base64Data = await blobToBase64(data);
    } else {
      base64Data = arrayBufferToBase64(data);
    }
    
    const result = await Filesystem.writeFile({
      path: fileName,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true
    });
    
    await showToast(`File saved to Documents/${fileName}`);
    
  } catch (error) {
    console.error('Error saving file:', error);
    throw new Error('Failed to save file');
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result as string;
      resolve(base64.split(',')[1]);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary);
}