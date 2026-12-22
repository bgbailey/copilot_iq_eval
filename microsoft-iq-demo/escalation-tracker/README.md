# Regional Escalation Tracker (Fabric Apps / Rayfin)

A pro-code variant of the [Microsoft IQ demo](../README.md)'s creator step: a Fabric app a creator builds from a Cowork brief, with history in Fabric and a bike-line drill-down. The 20-minute version shows an app built in Cowork itself and keeps this one as a fallback.

- **Actuals are live** from the certified `Sales Analytics` semantic model through the `fabric-semanticmodel` connector with delegated auth, so each viewer's row-level security applies.
- **Plan targets** are copied from the approved FY2027 Q1 Regional Operating Plan into [`src/lib/escalation.ts`](src/lib/escalation.ts). They aren't row-level secured.
- **FIN-GOV-204** flags regions more than 5% either side of plan.
- **What moved?** runs live category and bike-line breakdowns for that region.
- **Updates** (owner, status, commentary) are appended to an `EscalationUpdate` table in the app's managed database. Nobody can edit or delete rows, and the server accepts a row only when `updatedBy` matches the signed-in user's email. The app doesn't send email.
- **Notes aren't region-secured.** Anyone who can open the app can read every note and add one for any region, so share it only with the Regional Finance Desk. The newest entry is chosen by the browser's timestamp.

## Deploy

Keep real IDs out of Git: copy this folder to a local staging folder, set `workspaceId` and `itemId` for the `sales` connector in the copy's `rayfin/rayfin.yml`, then:

```powershell
npm install
npm run build
npx @microsoft/rayfin-cli@1.36.2 up --workspace-id <app-workspace-id> --tenant <tenant-id>
```

`rayfin up` needs the **Fabric Apps** tenant setting, the **Semantic Model Execute Queries REST API** setting, and a workspace role of Contributor or higher. Viewers need access to the app and read permission on the model. The sign-in opens a pop-up window, so the browser must allow pop-ups for the app.

Sign-in without a browser prompt: set `RAYFIN_TOKEN` to a Power BI audience token for the deploying account, for example `az account get-access-token --resource https://analysis.windows.net/powerbi/api --query accessToken -o tsv`, and clear it afterwards.
