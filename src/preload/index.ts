import { contextBridge } from "electron";
import { PRELOAD_FACTS_ARGUMENT, type PreloadFacts } from "../shared/app.ts";
import { createBridge } from "./bridge.ts";

const argument = process.argv.find((value) => value.startsWith(PRELOAD_FACTS_ARGUMENT));
if (argument === undefined) throw new Error("The app facts are missing.");
const facts = JSON.parse(decodeURIComponent(argument.slice(PRELOAD_FACTS_ARGUMENT.length))) as PreloadFacts;

contextBridge.exposeInMainWorld("desktopBridge", createBridge(facts));
