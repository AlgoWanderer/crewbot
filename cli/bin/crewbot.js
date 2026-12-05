#!/usr/bin/env node
// Dev entry: run the TypeScript source directly. (Published builds will be bundled.)
import { register } from "tsx/esm/api";
register();
await import("../src/index.ts");
