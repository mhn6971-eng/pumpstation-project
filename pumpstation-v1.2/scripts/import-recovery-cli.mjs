// Experimental helper: imports an already-completed backup bundle; does not restore it.
import { importRecoveryBundle } from './recovery-bundle-import.mjs';
if (process.argv.length !== 4) {
  console.error('Usage: node import-recovery-cli.mjs <completed-bundle-folder> <separate-install-bundles-folder>');
  process.exit(2);
}
try {
  const result = await importRecoveryBundle({ sourceDir: process.argv[2], targetBundlesDir: process.argv[3] });
  console.log(`Imported ${result.name}; ${result.files} files passed copy checksum checks.`);
  console.log('Import is NOT restore; verify and restore inside the separate app.');
} catch (e) {
  console.error(`Import failed: ${e instanceof Error ? e.message : String(e)}`);
  console.error('Original backup was not removed. Do not use a partial destination.');
  process.exitCode = 1;
}
