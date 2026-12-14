/* Phone app only: an Android WebView cannot download or print by itself, so hand both to the app. */
out = async function (ext, make) {
  try {
    save();
    const name = ($('title').value.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || NAMES[cur.type]) + '.' + ext;
    const reader = new FileReader();
    reader.onload = () => Android.save(name, reader.result.split(',')[1] || '');
    reader.readAsDataURL(await make());
  } catch (e) { console.error(e); status('Download failed. Please try again.'); }
};
pdf = function () { save(); fillPrint(); Android.print($('title').value || 'Royal Office'); };
