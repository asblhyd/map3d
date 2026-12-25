import { css } from "@emotion/react";
import { Inbox, ListChecks, LogIn, LogOut, Minus, Plus, Send, ShieldCheck, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useViewStore } from "@/state/viewStore";
import { useAuthStore } from "@/state/authStore";
import { useContribStore } from "@/state/contribStore";
import { changedDrafts, useEditStore } from "@/state/editStore";
import { draftErrors } from "@/edit/drafts";
import { UI, iconSize, mobile, pillButton, primaryButton, panel } from "./styles";

const menuItem = css({
  width: "100%",
  display: "flex",
  alignItems: "center",
  gap: 8,
  border: "none",
  background: "transparent",
  borderRadius: 10,
  padding: "8px 10px",
  fontSize: 14,
  color: UI.text,
  cursor: "pointer",
  ":hover": { backgroundColor: UI.surfaceHover },
});

const countBadge = css({
  marginLeft: "auto",
  minWidth: 20,
  padding: "0 6px",
  boxSizing: "border-box",
  borderRadius: 10,
  backgroundColor: UI.accent,
  color: "#ffffff",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: "20px",
  textAlign: "center",
});

function AccountButton() {
  const { status, user, notice, signIn, signOut, clearNotice } = useAuthStore();
  const setPanel = useContribStore((s) => s.setPanel);
  // the panels would cover the edit tools: leave Edit mode first
  const editing = useEditStore((s) => s.active);
  const queueSize = useContribStore((s) => s.queue.length);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(clearNotice, 4000);
    return () => clearTimeout(t);
  }, [notice, clearNotice]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (status === "unknown" || status === "unavailable") return null;

  return (
    <div ref={box} css={css({ position: "relative" })}>
      {status === "signedIn" && user ? (
        <button
          css={[pillButton, css({ overflow: "hidden" }), open && css({ backgroundColor: UI.surfaceHover })]}
          aria-label={`Account @${user.login}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {user.avatarUrl ? (
            <img src={user.avatarUrl} alt="" width={34} height={34} css={css({ width: 34, height: 34, borderRadius: 17, display: "block" })} />
          ) : (
            <User css={iconSize(17)} />
          )}
        </button>
      ) : (
        <button
          css={[pillButton, css({ padding: "0 14px 0 12px", fontSize: 14, fontWeight: 600, [mobile]: { padding: 0, width: UI.barHeight } })]}
          aria-label="Sign in with GitHub"
          title="Sign in with GitHub"
          onClick={signIn}
        >
          {/* the bracket on the right carries most of the glyph's weight: alone in the circle it is nudged 1px left to look centred */}
          <LogIn css={[iconSize(16), css({ [mobile]: { transform: "translateX(-1px)" } })]} />
          <span css={css({ color: UI.text, [mobile]: { display: "none" } })}>Sign in</span>
        </button>
      )}

      {open && user && (
        <div
          role="menu"
          css={[panel, css({ position: "absolute", top: UI.barHeight + 8, right: 0, width: 220, borderRadius: 16, padding: 6, zIndex: 40 })]}
        >
          <div css={css({ padding: "8px 10px 10px", borderBottom: `1px solid ${UI.line}`, marginBottom: 4 })}>
            <div css={css({ fontSize: 14, fontWeight: 600 })}>@{user.login}</div>
            <div css={css({ fontSize: 12, color: UI.icon, marginTop: 2, display: "flex", alignItems: "center", gap: 4 })}>
              {user.isAdmin ? (
                <>
                  <ShieldCheck css={iconSize(13)} /> Admin
                </>
              ) : (
                "Contributor"
              )}
            </div>
          </div>
          <button
            role="menuitem"
            css={menuItem}
            disabled={editing}
            title={editing ? "Exit Edit mode first" : undefined}
            onClick={() => {
              setOpen(false);
              setPanel("mine");
            }}
          >
            <ListChecks css={iconSize(15)} /> My contributions
          </button>
          {user.isAdmin && (
            <button
              role="menuitem"
              css={menuItem}
              disabled={editing}
              title={editing ? "Exit Edit mode first" : undefined}
              onClick={() => {
                setOpen(false);
                setPanel("review");
              }}
            >
              <Inbox css={iconSize(15)} /> Review queue
              {queueSize > 0 && <span css={countBadge}>{queueSize}</span>}
            </button>
          )}
          <button
            role="menuitem"
            css={menuItem}
            onClick={() => {
              setOpen(false);
              signOut();
            }}
          >
            <LogOut css={iconSize(15)} /> Sign out
          </button>
        </div>
      )}

      {notice && !open && (
        <div
          role="status"
          css={[panel, css({ position: "absolute", top: UI.barHeight + 8, right: 0, whiteSpace: "nowrap", padding: "8px 14px", borderRadius: 14, fontSize: 13, fontWeight: 500 })]}
        >
          {notice}
        </div>
      )}
    </div>
  );
}

/** Edit mode, in the Download button's place: Contribute (yellow) sends the changes for review, Exit leaves */
function EditButtons() {
  const count = useEditStore((s) => changedDrafts(s).length);
  const broken = useEditStore((s) => changedDrafts(s).some((d) => draftErrors(d).length > 0));
  const s = useEditStore.getState();
  return (
    <>
      <button
        css={[pillButton, css({ padding: "0 14px", fontSize: 14, fontWeight: 600, color: UI.text, gap: 6 })]}
        aria-label="Exit Edit mode"
        title="Exit Edit mode (Esc)"
        onClick={() => s.requestExit()}
      >
        <X css={iconSize(16)} />
        <span css={css({ [mobile]: { display: "none" } })}>Exit</span>
      </button>
      <button
        css={[
          primaryButton,
          css({
            backgroundColor: UI.contribute,
            color: UI.contributeFg,
            ":hover": { backgroundColor: UI.contributeHover },
            [mobile]: { padding: 0, width: UI.barHeight },
          }),
        ]}
        aria-label="Contribute"
        title={broken ? "Some changed buildings can't be submitted yet" : count ? `Send ${count} changed ${count === 1 ? "building" : "buildings"} for review` : "Change a building first"}
        disabled={!count}
        onClick={() => s.setDialog("contribute")}
      >
        <Send css={iconSize(16)} />
        <span css={css({ [mobile]: { display: "none" } })}>Contribute{count ? ` (${count})` : ""}</span>
      </button>
    </>
  );
}

export function TopBar() {
  const zoom = useViewStore((s) => s.zoom);
  const editing = useEditStore((s) => s.active);

  return (
    <div
      css={css({
        position: "fixed",
        top: UI.top,
        left: UI.sideLeft,
        right: UI.side,
        display: "grid",
        // the search box gives up width before the buttons on either side do
        gridTemplateColumns: "1fr minmax(0, 464px) 1fr",
        alignItems: "center",
        gap: 16,
        zIndex: 30,
        pointerEvents: "none",
        "& > *": { pointerEvents: "auto" },
        [mobile]: { left: 16, right: 16, top: 16, gridTemplateColumns: "auto 1fr auto", gap: 8 },
      })}
    >
      <div />
      <div />

      <div css={css({ justifySelf: "end", display: "flex", alignItems: "center", gap: 16, [mobile]: { gap: 8 } })}>
        <div
          css={css({
            display: "flex",
            height: UI.barHeight,
            borderRadius: UI.barHeight / 2,
            backgroundColor: UI.surface,
            overflow: "hidden",
            [mobile]: { display: "none" },
          })}
        >
          <button css={[pillButton, css({ width: 36, borderRadius: 0 })]} aria-label="Zoom in" onClick={() => zoom(0.7)}>
            <Plus css={iconSize(17)} />
          </button>
          <button css={[pillButton, css({ width: 36, borderRadius: 0 })]} aria-label="Zoom out" onClick={() => zoom(1.4)}>
            <Minus css={iconSize(17)} />
          </button>
        </div>
        <AccountButton />
        {editing && <EditButtons />}
      </div>
    </div>
  );
}
