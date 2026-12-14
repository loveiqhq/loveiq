import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { getCoachConfig, screenSettingsOf } from "@features/mira/server/coach-config";
import { getMiraAccount } from "@features/mira/server/session";
import { MiraScreenSettingsProvider } from "@features/mira/ui/MiraScreenSettings";
import { getProfile, listChats } from "@features/mira/server/store";
import { MiraLookRoot } from "@features/mira/ui/MiraLook";
import { MiraNavRoot } from "@features/mira/ui/MiraSidebar";
import { LOOK_COOKIE, SIDEBAR_COOKIE, parseLook, sidebarClosed } from "@features/mira/ui/prefs";

/**
 * Every Mira page, in the theme and text size this browser chose (Settings › Appearance), read
 * from its cookie here so the first HTML is already right: no flash of the wrong theme, no script.
 * System follows the device in CSS (tailwind.config.js).
 *
 * Signed in, also the account's country, so "Need support right now?" lists its lines first on
 * every page (round-2 SET-9), and the account's chats with its name, so the sidebar
 * (MiraSidebar.tsx) has them from the first paint, open or closed as this browser left it. A
 * layout renders again only on a full load or a refresh (sign-in, sign-out and deleting the
 * account refresh); a failed read keeps the lines' usual order, and the sidebar says its chats
 * didn't load, with Try again.
 */
export default async function MiraLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const account = await getMiraAccount();
  // The coach studio's published settings the chat screen shows (else the ones in code).
  const live = await getCoachConfig();
  const [profile, chats] = account
    ? await Promise.all([
        getProfile(account.id).catch(() => null),
        listChats(account.id).catch(() => null),
      ])
    : [null, null];
  return (
    <MiraLookRoot
      initial={parseLook(jar.get(LOOK_COOKIE)?.value)}
      country={profile?.country ?? null}
    >
      <MiraNavRoot
        chats={chats}
        failed={Boolean(account) && chats === null}
        remember={profile?.remember_chats ?? true}
        name={profile?.name ?? null}
        email={account?.email ?? null}
        timeZone={profile?.time_zone ?? null}
        // The server's clock as it draws the page: the browser groups the chat list the same.
        // eslint-disable-next-line react-hooks/purity
        now={Date.now()}
        closed={sidebarClosed(jar.get(SIDEBAR_COOKIE)?.value)}
      >
        <MiraScreenSettingsProvider value={screenSettingsOf(live.config)}>
          {children}
        </MiraScreenSettingsProvider>
      </MiraNavRoot>
    </MiraLookRoot>
  );
}
