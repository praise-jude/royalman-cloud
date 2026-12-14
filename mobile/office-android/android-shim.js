/* Phone app only: an Android WebView cannot download or print by itself, so hand both to the app. */
out = async function (ext, make) {
  try {
    save();
    const name = fileName() + '.' + ext;
    const reader = new FileReader();
    reader.onload = () => Android.save(name, reader.result.split(',')[1] || '');
    reader.readAsDataURL(await make());
  } catch (e) { console.error(e); status('Download failed. Please try again.'); }
};
pdf = function () { save(); fillPrint(); Android.print($('title').value || 'Royal Office'); };
/* a file chosen with "Open with" goes through the same code as the "Open a file" button */
function openIncoming(name, base64) {
  if (cur) save();
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  if (/\.txt$/i.test(name)) {
    if (bytes.length > 1000000) return alert('That text file is too large (over 1 MB).');
    const box = el('div');
    for (const line of new TextDecoder().decode(bytes).split(/\r?\n/)) box.append(el('p', line ? { textContent: line } : { innerHTML: '<br>' }));
    create('doc', { html: box.innerHTML }, name.replace(/\.[^.]+$/, ''));
    return;
  }
  const hand = new DataTransfer();
  hand.items.add(new File([bytes], name));
  $('import').files = hand.files;
  $('import').dispatchEvent(new Event('change'));
}
