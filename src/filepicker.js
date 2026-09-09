/**
 * File pickers that remember the last-used directory per picker `id`
 * (Chromium's File System Access API supports this natively), falling
 * back to a plain `<input type="file">` in browsers without it (no
 * per-directory memory there, since that API has no equivalent hook).
 */
export async function pickFiles({ id, multiple, description, accept }) {
  if (window.showOpenFilePicker) {
    try {
      const handles = await window.showOpenFilePicker({
        id,
        multiple: !!multiple,
        types: [{ description, accept }],
      });
      return Promise.all(handles.map((h) => h.getFile()));
    } catch (e) {
      if (e.name === 'AbortError') return null; // user cancelled the picker
      throw e;
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !!multiple;
    input.accept = Object.values(accept).flat().join(',');
    input.addEventListener('change', () => resolve(Array.from(input.files)), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}
