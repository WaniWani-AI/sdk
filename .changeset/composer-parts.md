---
"@waniwani/chat": minor
---

The in-page box of `composer` mode exposes four part classes, so a page can restyle it from CSS: `ww-composer-box` (the box), `ww-composer-field` (the row inside it), `ww-composer-input` (the text field, or the label in trigger form) and `ww-composer-send` (the send button). They work from a stylesheet loaded after `styles.css` in React, and from the `data-css` file on the script tag. The box's send button also follows `sendIcon` (`data-send-icon`) now, as the panel's already did, so `"right"` draws a right arrow in both places.
