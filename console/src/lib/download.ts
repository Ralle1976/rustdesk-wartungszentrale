// One way for the browser to save an export: the file the export route returned, under the name it named
// in its content-disposition header (or a fallback when it named none). Both exports read this way.
export async function downloadResponse(res: Response, fallbackName: string): Promise<void> {
  const fileMatch = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '');
  const blob = await res.blob();
  const downloadUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = fileMatch?.[1] ?? fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(downloadUrl);
}
