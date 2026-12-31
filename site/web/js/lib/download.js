// Support delayed blob delivery in WebView. A cross-origin web app uses its
// own document. The helper script passes the actual host window explicitly.
export function downloadBlob(blob,name,win=globalThis) {
  const link=win.document.createElement('a');
  const url=win.URL.createObjectURL(blob);
  link.href=url;
  link.download=name;
  try {
    win.document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    win.setTimeout(()=>win.URL.revokeObjectURL(url),4000);
  }
}
