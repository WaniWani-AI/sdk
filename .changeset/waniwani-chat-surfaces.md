---
"@waniwani/chat": minor
---

`WaniwaniChat` now renders every surface the script tag does. Set `overrides.mode` to `"composer"` for an input in the page that opens the chat panel on the first message, or to `"floating"` for the docked bar. The default stays `"inline"`. `overrides` also takes the script's other look options: `panelLayout` (`"sidebar"` for a full-height column on the right), `panelDockable`, `panelHistory`, `composer` (`variant`, `size`, `showSuggestions`, `align`, `trigger`, `mobileTrigger`), `launcherText`, `sendIcon`, `suggestionsPosition`, `menu`, `restartConfirm`, `showTableToolbar`, `appearDelay`, `hideAtBottom` and the `dock*` options. The composer and the floating bar are the same components `embed.js` mounts, so `token`, `channelId`, `visitorId`, `appearance.variables` and `--ww-*` / `--ww-composer-*` CSS work the same way. The panel renders at the end of `<body>`: put `--ww-*` properties it should use on `:root`. The new `ComposerAppearance`, `ComposerVariant`, `ComposerSize`, `PanelLayout`, `DockChipsTrigger` and `DockClick` types are exported.

```tsx
<WaniwaniChat
  token="wwp_..."
  channelId="..."
  visitorId={() => amplitude.getDeviceId()}
  overrides={{
    mode: "composer",
    panelLayout: "sidebar",
    composer: { variant: "outline" },
    sendIcon: "right",
    appearance: { theme: "light" },
  }}
/>
```
