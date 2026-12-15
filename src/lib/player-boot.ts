/**
 * Classic inline script at the top of the standalone player's index.html,
 * shared by the ZIP export and published deployments. It runs before the
 * deferred module bundle and uses only ES5 so it cannot fail where the
 * bundle would.
 *
 * - crypto.randomUUID exists only in secure contexts. A ZIP served over
 *   plain http from a LAN address (`vite --host`, `npx serve`) still has
 *   crypto.getRandomValues, so define an RFC 4122 version 4 equivalent.
 * - If the bundle throws or fails to load before the game mounts, replace
 *   the blank page with a readable message. A mounted game
 *   (main[data-ready]) is never touched, and file:// keeps its own serving
 *   instructions.
 */
export const PLAYER_START_ERROR_MESSAGE =
  "This game could not start here. Open it from https:// or localhost, or publish it.";

export const PLAYER_BOOT_SCRIPT = `(function(){var c=window.crypto;if(c&&typeof c.randomUUID!=="function"&&typeof c.getRandomValues==="function")try{c.randomUUID=function(){var b=c.getRandomValues(new Uint8Array(16)),h=[],i;b[6]=b[6]&15|64;b[8]=b[8]&63|128;for(i=0;i<16;i++)h.push((b[i]+256).toString(16).slice(1));h=h.join("");return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20)}}catch(e){}var shown=false;function fail(){var r=document.getElementById("root");if(shown||!r||location.protocol==="file:"||document.querySelector("main[data-ready]"))return;shown=true;var d=document.createElement("div");d.id="orbsie-start-error";d.setAttribute("role","alert");d.style.cssText="max-width:34rem;margin:12vh auto;padding:24px;font:16px/1.5 system-ui,sans-serif;color:#31594c";d.textContent=${JSON.stringify(PLAYER_START_ERROR_MESSAGE)};while(r.firstChild)r.removeChild(r.firstChild);r.appendChild(d)}window.addEventListener("error",function(e){var t=e.target;if(t&&t!==window&&t.tagName!=="SCRIPT")return;fail()},true);window.addEventListener("unhandledrejection",fail)})()`;

/** The inline element; the script has no `</` or `<!--`, so it cannot end early. */
export const PLAYER_BOOT_SCRIPT_TAG = `<script>${PLAYER_BOOT_SCRIPT}</script>`;
