import { useCallback, useEffect, useState, useRef } from 'react';
import { Editor } from './editor';
import type { FileContent } from './sync';
import {
  addMessageHandler,
  requestInit,
  writeAsset,
} from '../messaging';
import type { HostToUIMessage, SlashMDSettings, ThemeOverrides } from '../types';

export function App() {
  // Wrapped in an object so that every message from the host counts as an update, even when it
  // restores text we have seen before (e.g. the user reverts the file)
  const [content, setContent] = useState<FileContent | null>(null);
  const [settings, setSettings] = useState<SlashMDSettings | null>(null);
  const [assetBaseUri, setAssetBaseUri] = useState<string | undefined>(undefined);
  const [documentDirUri, setDocumentDirUri] = useState<string | undefined>(undefined);
  const [themeOverrides, setThemeOverrides] = useState<ThemeOverrides | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const pendingAssetCallback = useRef<((relPath: string) => void) | null>(null);

  useEffect(() => {
    console.log('SlashMD App: Setting up message handler');
    const removeHandler = addMessageHandler((message: HostToUIMessage) => {
      console.log('SlashMD App: Handling message:', message.type);
      switch (message.type) {
        case 'DOC_INIT':
          console.log('SlashMD App: Received DOC_INIT with', message.text?.length, 'chars');
          setContent({ text: message.text, revision: message.revision });
          setSettings(message.settings);
          setAssetBaseUri(message.assetBaseUri);
          setDocumentDirUri(message.documentDirUri);
          setThemeOverrides(message.themeOverrides);
          break;

        case 'DOC_CHANGED':
          setContent({ text: message.text, revision: message.revision });
          break;

        case 'SETTINGS_CHANGED':
          setSettings(message.settings);
          setThemeOverrides(message.themeOverrides);
          break;

        case 'ASSET_WRITTEN':
          if (pendingAssetCallback.current) {
            pendingAssetCallback.current(message.relPath);
            pendingAssetCallback.current = null;
          }
          break;

        case 'ERROR':
          setError(message.message);
          setTimeout(() => setError(null), 5000);
          break;
      }
    });

    // Request initial content
    requestInit();

    return removeHandler;
  }, []);

  // Apply theme overrides as CSS variables
  useEffect(() => {
    if (!themeOverrides) return;

    const root = document.documentElement;
    for (const [property, value] of Object.entries(themeOverrides)) {
      root.style.setProperty(property, value);
    }
  }, [themeOverrides]);

  const handleImagePaste = useCallback(
    (dataUri: string, callback: (relPath: string) => void) => {
      pendingAssetCallback.current = callback;
      writeAsset(dataUri);
    },
    []
  );

  if (content === null) {
    return (
      <div className="loading">
        <div className="loading-spinner" />
        <span>Loading document...</span>
      </div>
    );
  }

  return (
    <div className="app">
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <Editor
        content={content}
        assetBaseUri={assetBaseUri}
        documentDirUri={documentDirUri}
        imagePathResolution={settings?.imagePathResolution ?? 'document'}
      />
    </div>
  );
}
