import { clipboard, Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from "electron";
import { externalUrl } from "./links.ts";

type Params = Pick<
  ContextMenuParams,
  "dictionarySuggestions" | "editFlags" | "isEditable" | "linkURL" | "mediaType" | "misspelledWord" | "selectionText"
>;

interface Actions {
  readonly replace: (word: string) => void;
  readonly copyText: (text: string) => void;
  readonly copyImage: () => void;
}

/** The entries for a right-click, or none where there is nothing to copy or edit. */
export function contextMenuTemplate(params: Params, actions: Actions): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = [];
  if (params.isEditable && params.misspelledWord) {
    const words = params.dictionarySuggestions.slice(0, 5);
    groups.push(
      words.length > 0
        ? words.map((word) => ({ label: word, click: () => actions.replace(word) }))
        : [{ label: "Keine Vorschläge", enabled: false }],
    );
  }
  const link = externalUrl(params.linkURL);
  if (link !== null) groups.push([{ label: "Link kopieren", click: () => actions.copyText(link.replace(/^mailto:/, "")) }]);
  if (params.mediaType === "image") groups.push([{ label: "Bild kopieren", click: actions.copyImage }]);
  const { canCut, canCopy, canPaste, canSelectAll } = params.editFlags;
  if (params.isEditable) {
    groups.push([
      { role: "cut", label: "Ausschneiden", enabled: canCut },
      { role: "copy", label: "Kopieren", enabled: canCopy },
      { role: "paste", label: "Einsetzen", enabled: canPaste },
      { role: "selectAll", label: "Alles auswählen", enabled: canSelectAll },
    ]);
  } else if (params.selectionText.trim() !== "") {
    groups.push([{ role: "copy", label: "Kopieren", enabled: canCopy }]);
  }
  return groups.flatMap((group, index) => (index === 0 ? group : [{ type: "separator" as const }, ...group]));
}

/** Electron shows no menu of its own. Where the UI has one, the page keeps the event and this never runs. */
export function installContextMenu(window: BrowserWindow): void {
  const contents = window.webContents;
  contents.on("context-menu", (_event, params) => {
    const template = contextMenuTemplate(params, {
      replace: (word) => contents.replaceMisspelling(word),
      copyText: (text) => clipboard.writeText(text),
      copyImage: () => contents.copyImageAt(params.x, params.y),
    });
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window });
  });
}
