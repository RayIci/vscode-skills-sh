import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { isTab, tabs, type FolderInfo, type Tab, type ThemeMode } from "../shared/protocol";
import { initialView, onState, persistView, send } from "./bridge";
import { Button } from "./components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Discover } from "./Discover";
import { Installed } from "./Installed";
import { Saved } from "./Saved";
import { Recommendations } from "./Recommendations";
import type { SkillSelection } from "./skill-types";

const tabLabels: Record<Tab, string> = {
  discover: "Discover", installed: "Installed", saved: "Saved", recommendations: "Recommendations",
};
const themeLabels: Record<ThemeMode, string> = {
  vscode: "Match VS Code", light: "Light", dark: "Dark",
};

export function App() {
  const [view, setView] = useState(initialView);
  const [theme, setTheme] = useState<ThemeMode>("vscode");
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [trusted, setTrusted] = useState(false);
  const [counts, setCounts] = useState({ workspace: 0, global: 0 });
  const [updates, setUpdates] = useState<{ scope: "workspace" | "global"; key: number }>();
  const [externalSkill, setExternalSkill] = useState<SkillSelection>();
  const [inventoryEpoch, setInventoryEpoch] = useState(0);

  useEffect(() => onState((state) => {
    setTheme(state.theme);
    setFolders(state.folders);
    setTrusted(state.trusted);
  }), []);
  useEffect(() => { persistView(view); }, [view]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  function selectTab(tab: unknown) {
    if (isTab(tab)) setView((old) => ({ ...old, tab }));
  }

  function openSkill(skill: SkillSelection) {
    setExternalSkill(skill);
    selectTab("discover");
  }

  const folder = folders.find((item) => item.uri === view.folderUri) ?? folders[0];

  function chooseTheme(value: string) {
    if (value !== "vscode" && value !== "light" && value !== "dark") return;
    setTheme(value);
    send({ type: "theme", mode: value });
  }

  function showUpdates(scope: "workspace" | "global") {
    setUpdates((previous) => ({ scope, key: (previous?.key ?? 0) + 1 }));
    selectTab("installed");
  }

  function invalidateInventory() {
    setInventoryEpoch((epoch) => epoch + 1);
  }

  return (
    <main className="manager">
      <header className="manager-header">
        <h1>Skills Manager</h1>
        <div className="manager-controls">
          {(["workspace", "global"] as const).map((scope) => counts[scope] > 0 && (
            <Button className="update-count" key={scope} variant="outline" size="sm" onClick={() => showUpdates(scope)}>
              {scope === "workspace" ? "Workspace" : "Global"} · {counts[scope]} {counts[scope] === 1 ? "update" : "updates"}
            </Button>
          ))}
          {folders.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" aria-label="Choose workspace folder" />}>
                <span className="truncate">{folder?.name}</span><ChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={folder?.uri} onValueChange={(folderUri) => {
                  setCounts((old) => ({ ...old, workspace: 0 }));
                  setView((old) => ({ ...old, folderUri }));
                }}>
                  {folders.map((item) => (
                    <DropdownMenuRadioItem key={item.uri} value={item.uri}>
                      <span>{item.name}<small className="block max-w-75 truncate text-muted-foreground">{item.displayPath}</small></span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : <span className="workspace-label" title={folder?.displayPath}>{folder?.name ?? "No workspace open"}</span>}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" aria-label="Choose theme" />}>
              Theme: {theme === "vscode" ? "VS Code" : themeLabels[theme]}
              <ChevronDown data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuRadioGroup value={theme} onValueChange={chooseTheme}>
                  {Object.entries(themeLabels).map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value}>{label}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <Tabs value={view.tab} onValueChange={selectTab}>
        <TabsList variant="line" aria-label="Skills Manager" className="manager-tabs">
          {tabs.map((tab) => <TabsTrigger key={tab} value={tab}>{tabLabels[tab]}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="discover" keepMounted>
          <Discover query={view.query} onQuery={(query) => setView((old) => ({ ...old, query }))}
            folders={folders} folder={folder} trusted={trusted} externalSkill={externalSkill}
            onInstalled={invalidateInventory} />
        </TabsContent>
        <TabsContent value="installed" keepMounted>
          <Installed active={view.tab === "installed"} folder={folder} trusted={trusted} updates={updates}
            inventoryEpoch={inventoryEpoch} onCounts={setCounts} onCatalog={openSkill} onChange={invalidateInventory} />
        </TabsContent>
        <TabsContent value="saved" keepMounted>
          <Saved active={view.tab === "saved"} folder={folder} trusted={trusted}
            onCatalog={openSkill} onInstalled={invalidateInventory} />
        </TabsContent>
        <TabsContent value="recommendations" keepMounted>
          <Recommendations active={view.tab === "recommendations"} onCatalog={openSkill} />
        </TabsContent>
      </Tabs>
    </main>
  );
}
