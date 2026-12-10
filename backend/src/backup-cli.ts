import {copyVerifiedDatabase} from "./services/backup.js";
async function main(){
  const [source,destination]=process.argv.slice(2);
  if(!source||!destination||process.argv.length!==4)throw Error("Usage: node dist/backup-cli.js /absolute/source.db /absolute/new-copy.db");
  await copyVerifiedDatabase(source,destination);
  console.log("Verified SQLite copy created; existing database files unchanged.");
}
void main().catch(()=>{console.error("Database copy failed. Check paths, disk space, permissions and SQLite integrity; no existing destination was replaced.");process.exitCode=1;});
