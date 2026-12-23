import { bandColours, edge, emblem } from './theme.js';
import { h } from './dom.js';
import { plural, shortRace, signed } from './format.js';
import { toast } from './toast.js';

const FONT = '"Bricolage Grotesque", system-ui, sans-serif';
const WIDTH = 1080; const HEIGHT = 1350;

async function picture(drawing, width, height) {
  drawing.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  drawing.setAttribute('width', width); drawing.setAttribute('height', height);
  const image = new Image(width, height);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(drawing))}`;
  await image.decode();
  return image;
}

/** Draws the card on this device. It shows only the player's own result, never other names. */
async function drawCard({ race, code, score, exact, place, total, season }) {
  const { '--race': main, '--race-ink': ink } = bandColours(code);
  const canvas = h('canvas', { width: WIDTH, height: HEIGHT });
  const ctx = canvas.getContext('2d');
  await Promise.all([700, 800].map(weight => document.fonts.load(`${weight} 80px ${FONT}`))).catch(() => {});
  const write = (text, x, y, size, { weight = 700, color = ink, fit = WIDTH - 160 } = {}) => {
    do { ctx.font = `${weight} ${size}px ${FONT}`; size -= 4; } while (size > 20 && ctx.measureText(text).width > fit);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  };
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = main; ctx.fillRect(0, 0, WIDTH, 850);
  const end = edge(code);
  if (end) {
    const sun = end.classList.contains('edge-sun');
    ctx.drawImage(await picture(end, sun ? 240 : WIDTH, 120), sun ? WIDTH / 2 - 120 : 0, 849);
  }
  const sign = emblem(code);
  if (sign) ctx.drawImage(await picture(sign, 230, 230), WIDTH - 310, 80);
  write(`F1 Strategy League ${season}`, 80, 130, 42, { fit: sign ? 640 : WIDTH - 160 });
  write(shortRace(race), 80, 330, 120, { weight: 800, fit: sign ? 640 : WIDTH - 160 });
  write(signed(score), 72, 680, 320, { weight: 800 });
  write(Math.abs(score) === 1 ? 'point' : 'points', 80, 770, 60);
  write(plural(exact, 'exact call'), 80, 1090, 72, { color: '#17171c', weight: 800 });
  write(`Place ${place} in the league, ${signed(total)} in total`, 80, 1170, 46, { color: '#17171c' });
  write('f1-predictor-league.onrender.com', 80, 1270, 34, { color: '#5a5a66' });
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png'));
}

/** Opens the phone's own share menu. Where there is none, the picture is saved instead. */
export async function shareResult(result) {
  try {
    const file = new File([await drawCard(result)], 'f1-strategy-league.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] });
    const url = URL.createObjectURL(file);
    h('a', { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast('The picture is in your downloads.', { kind: 'success' });
  } catch (error) {
    if (error.name !== 'AbortError') toast('The picture could not be shared. Please try again.', { kind: 'error' });
  }
}
