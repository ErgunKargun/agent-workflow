/** Stands in for npm in tests. `aw` never starts it, because it runs what stands in the folder. */
console.error('npm was started');
process.exitCode = 1;
