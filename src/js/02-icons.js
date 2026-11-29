/* ---------- icons ----------
   Original line icons drawn for this app (24 x 24, 2 px round strokes; ".f" parts are filled). They replace the emoji
   the app used as icons, which rendered differently on every phone. icon("bell") returns an <svg> element; iconHTML()
   returns its markup. Weather icons carry their own colours (.w-* classes in the stylesheet). */
const ICONS = {
  today: '<path d="M3 18.5h18"/><path d="M6.5 18.5a5.5 5.5 0 0 1 11 0"/><path d="M12 4.5v3M5 8.2l2 1.6M19 8.2l-2 1.6M2.8 13.5h2.4M18.8 13.5h2.4"/>',
  parks: '<circle cx="12" cy="10" r="6.5"/><circle class="f" cx="12" cy="10" r="1.4"/><path d="M12 3.5v13M6.4 6.75l11.2 6.5M17.6 6.75 6.4 13.25"/><path d="M8.6 21 12 13l3.4 8M7 21h10"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path class="f" d="M7 13h3v3H7z"/>',
  map: '<path d="M9 4.5 3.5 6.6v13l5.5-2.1 6 2.1 5.5-2.1v-13l-5.5 2.1z"/><path d="M9 4.5v13M15 6.6v13"/>',
  more: '<rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20.5 4v5h-5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  bell: '<path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.6 2H4.4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  bellOn: '<path class="f" d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.6 2H4.4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  bolt: '<path class="f" d="M13.6 2.5 5 13.6h6.2L10.3 21.5l8.7-11.2h-6.3z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.4M12 17.1v.4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8 5.4-5.6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  locate: '<circle cx="12" cy="12" r="6.5"/><circle class="f" cx="12" cy="12" r="2.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  wrench: '<path d="M15.6 4.1a4.6 4.6 0 0 0-5.4 6L4 16.3a1.9 1.9 0 1 0 2.7 2.7l6.2-6.2a4.6 4.6 0 0 0 6-5.4l-2.7 2.7-2.4-.6-.6-2.4z"/>',
  utensils: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 21V3c-2.5 1.5-3.5 4-3.5 7.5V13H17"/>',
  sparkle: '<path d="M11 3.5l1.7 4.8L17.5 10l-4.8 1.7L11 16.5l-1.7-4.8L4.5 10l4.8-1.7z"/><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z"/>',
  list: '<path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="M3.8 6.5l1.2 1.2 2.2-2.4M3.8 12l1.2 1.2 2.2-2.4M3.8 17.5l1.2 1.2 2.2-2.4"/>',
  signpost: '<path d="M12 3v18M9 21h6"/><path d="M12 5h6.5l2 2.5-2 2.5H12M12 12.5H5.5l-2 2.5 2 2.5H12"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  contrast: '<circle cx="12" cy="12" r="8.5"/><path class="f" d="M12 3.5a8.5 8.5 0 0 1 0 17z"/>',
  up: '<path d="M7 16.5 16.5 7M9 7h7.5v7.5"/>',
  dn: '<path d="M7 7.5 16.5 17M16.5 9.5V17H9"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9" r="2.4"/><path d="M15.6 14.2A4.5 4.5 0 0 1 21 18.5"/>',
  external: '<path d="M14 4h6v6M20 4l-8.5 8.5"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  swap: '<path d="M4 8.5h14.5l-3.5-3.5M20 15.5H5.5L9 19"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.6"/><path d="M11 18.3h2"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  drop: '<path d="M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z"/>',
  wind: '<path d="M3 9h10.5a2.5 2.5 0 1 0-2.5-2.5M3 15h14.5a2.5 2.5 0 1 1-2.5 2.5M3 12h7"/>',
  therm: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 10v6.5"/>',
  ticket: '<path d="M3.5 8.5V6.5h17v2a2.5 2.5 0 0 0 0 5v2h-17v-2a2.5 2.5 0 0 0 0-5z"/><path d="M14.5 7v2M14.5 11v2M14.5 15v2"/>',
  photo: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-5-5-8 8"/>',
  ruler: '<path d="M4 15.5 15.5 4l4.5 4.5L8.5 20z"/><path d="M8 11.5l1.8 1.8M10.8 8.7l1.8 1.8M13.6 5.9l1.8 1.8"/>',
  single: '<circle cx="12" cy="7" r="3"/><path d="M6.5 20a5.5 5.5 0 0 1 11 0"/>',
  /* park map */
  walk: '<circle class="f" cx="13.2" cy="4.2" r="2"/><path d="M10 21l2.1-6.6 2.9 2.8V21M7.4 12l2.4-3.7 3.7-.6 2.3 3.1 2.7 1.2M12.1 14.4 11 9.2"/>',
  wc: '<circle class="f" cx="6.5" cy="4.6" r="2"/><path class="f" d="M4.6 8h3.8c.6 0 1.1.5 1.1 1.1V14H8.2v6.5H4.8V14H3.5V9.1C3.5 8.5 4 8 4.6 8z"/><path d="M12 3.5v17"/><circle class="f" cx="17.5" cy="4.6" r="2"/><path class="f" d="M16 8h3l2.4 7.4h-2.2v5.1h-3.4v-5.1h-2.2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  ride: '<path d="M3 17c2.6-7.5 5.4-11 8-11s3.4 5.5 6 5.5c1.5 0 2.7-1 4-2.5"/><path d="M3 20.5h18M7 20.5V14M11 20.5V9.5M15 20.5v-7.5M19 20.5v-8.5"/>',
  nav: '<path d="M12 3l7 17.5-7-4-7 4z"/>',
  navOn: '<path class="f" d="M12 3l7 17.5-7-4-7 4z"/>',
  compass: '<circle cx="12" cy="12" r="8.5"/><path class="f" d="M12 5.5l2.7 6.5H9.3z"/><path d="M9.3 12h5.4L12 18.5z"/>',
  sliders: '<path d="M4 7h9M17.5 7H20M4 17h2.5M11 17h9"/><circle cx="15.2" cy="7" r="2.3"/><circle cx="8.8" cy="17" r="2.3"/>',
  music: '<path d="M9 18V5.5l10-2V16"/><circle class="f" cx="6.6" cy="18" r="2.6"/><circle class="f" cx="16.6" cy="16" r="2.6"/>',
  access: '<circle class="f" cx="11" cy="4" r="2"/><path d="M11 7.5v6h5.5l2 5.5M7.6 10.3a5.6 5.6 0 1 0 7.7 7.9"/>',
  shade: '<path d="M3 12a9 9 0 0 1 18 0z"/><path d="M12 12v7a2 2 0 0 1-4 0"/>',
  train: '<rect x="5.5" y="3.5" width="13" height="13" rx="3"/><path d="M5.5 10h13M9 20.5l1.5-4M15 20.5l-1.5-4"/><circle class="f" cx="9" cy="13.3" r="1.1"/><circle class="f" cx="15" cy="13.3" r="1.1"/>',
  /* weather */
  "wx-sun": '<circle class="w-sun" cx="12" cy="12" r="4.4"/><path class="w-ray" d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M5.4 18.6l1.5-1.5M17.1 6.9l1.5-1.5"/>',
  "wx-clear-night": '<path class="w-moon" d="M18.6 14.8A7 7 0 0 1 9.2 5.4a7 7 0 1 0 9.4 9.4z"/>',
  "wx-cloud": '<path class="w-cloud" d="M7.2 18.5h9.9a3.9 3.9 0 0 0 .5-7.8 5.4 5.4 0 0 0-10.4-1.1 4.5 4.5 0 0 0 0 8.9z"/>',
  "wx-partly": '<circle class="w-sun" cx="8.6" cy="8.4" r="3.4"/><path class="w-ray" d="M8.6 2.4v1.3M3.9 4.4l.9.9M2.6 8.4h1.3M13.3 4.4l-.9.9"/><path class="w-cloud" d="M9.4 20h8.1a3.4 3.4 0 0 0 .4-6.8 4.7 4.7 0 0 0-9-1 3.9 3.9 0 0 0 .5 7.8z"/>',
  "wx-rain": '<path class="w-cloud" d="M7.2 14.6h9.9a3.9 3.9 0 0 0 .5-7.8 5.4 5.4 0 0 0-10.4-1.1 4.5 4.5 0 0 0 0 8.9z"/><path class="w-drop" d="M8.3 17.4l-1.1 2.6M12.3 17.4l-1.1 2.6M16.3 17.4l-1.1 2.6"/>',
  "wx-showers": '<circle class="w-sun" cx="8" cy="7.4" r="3"/><path class="w-ray" d="M8 2.3v1.2M3.7 4.1l.8.8M2.4 7.4h1.2"/><path class="w-cloud" d="M9.6 15.6h7.9a3.3 3.3 0 0 0 .4-6.6 4.6 4.6 0 0 0-8.8-1 3.8 3.8 0 0 0 .5 7.6z"/><path class="w-drop" d="M10.6 18l-.9 2.3M14.4 18l-.9 2.3"/>',
  "wx-storm": '<path class="w-cloud" d="M7.2 14.3h9.9a3.9 3.9 0 0 0 .5-7.8 5.4 5.4 0 0 0-10.4-1.1 4.5 4.5 0 0 0 0 8.9z"/><path class="w-bolt" d="M12.9 12.6 9.4 17.6h3l-1.2 4.2 4.6-6h-3.1l1.1-3.2z"/>'
};
function iconHTML(name, cls) {
  return `<svg class="ico${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ""}</svg>`;
}
const iconTpl = document.createElement("template");
function icon(name, cls) {
  iconTpl.innerHTML = iconHTML(name, cls);
  return iconTpl.content.firstChild;
}
// The page shell marks its icon slots with data-icon (tab bar, top bar, sheet and map buttons).
document.querySelectorAll("[data-icon]").forEach(e => e.prepend(icon(e.dataset.icon)));
