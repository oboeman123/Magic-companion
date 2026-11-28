// Runs once a day and asks Netlify to rebuild the site. Each rebuild runs tools/dining_refresh.py (see netlify.toml),
// which downloads Disney's current menus and re-checks every restaurant link.
//
// Setup (one time): in Netlify, go to Project configuration > Build & deploy > Build hooks, add a hook, copy its URL,
// then add it under Project configuration > Environment variables as MENU_BUILD_HOOK.

export default async () => {
  const hook = process.env.MENU_BUILD_HOOK;
  if (!hook) {
    console.log("MENU_BUILD_HOOK is not set, so no rebuild was started.");
    return new Response("MENU_BUILD_HOOK missing", { status: 500 });
  }
  const res = await fetch(hook, { method: "POST", body: "{}" });
  console.log(`Daily menu refresh: build hook answered HTTP ${res.status}`);
  return new Response("ok");
};

// 09:00 UTC = 5:00 AM in Orlando during daylight saving time (4:00 AM in winter), before the parks open.
export const config = { schedule: "0 9 * * *" };
