#!/usr/bin/env node
import { main } from "../src/cli.mjs";

main(process.argv.slice(2)).catch((error) => {
  console.error(error?.message || String(error));
  if (process.env.HIVE115_DEBUG && error?.stack) {
    console.error(error.stack);
  }
  process.exitCode = 1;
});
