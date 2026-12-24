import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import type { InstalledSkill, InstallOutcome, Scope } from "../shared/contracts";
import { isTab, tabs, type FolderInfo, type Tab, type ThemeMode } from "../shared/protocol";
import type { RepositoryRecommendation } from "../shared/recommendations";
import { initialView, onState, persistView, send } from "./bridge";
import { Button } from "./components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsIndicator, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Discover } from "./Discover";
import { InstallReview } from "./InstallReview";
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
type DiscoverOrigin = { tab: Exclude<Tab, "discover">; control: HTMLElement | null; scroll: number };
type InstallSession = {
  skills: SkillSelection[];
  repository?: RepositoryRecommendation;
  trigger: HTMLElement | null;
  onOutcomes?(outcomes: InstallOutcome[]): void;
  fallbackFocus?(): HTMLElement | null;
};

export function App() {
  const [view, setView] = useState(initialView);
  const [theme, setTheme] = useState<ThemeMode>("vscode");
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [trusted, setTrusted] = useState(false);
  const [hostReady, setHostReady] = useState(false);
  const [counts, setCounts] = useState({ workspace: 0, global: 0 });
  const [installedRoute, setInstalledRoute] = useState<{ scope: Scope["kind"]; updatesOnly: boolean; item?: InstalledSkill }>();
  const [installation, setInstallation] = useState<InstallSession>();
  const [externalSkill, setExternalSkill] = useState<SkillSelection>();
  const [discoverRequest, setDiscoverRequest] = useState<{ mode: "catalog" | "repository" }>();
  const [origin, setOrigin] = useState<DiscoverOrigin>();
  const [inventoryEpoch, setInventoryEpoch] = useState(0);

  useEffect(() => onState((state) => {
    setTheme(state.theme);
    setFolders(state.folders);
    setTrusted(state.trusted);
    setHostReady(true);
  }), []);
  useEffect(() => { persistView(view); }, [view]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  function selectTab(tab: unknown) {
    if (isTab(tab)) setView((old) => ({ ...old, tab }));
  }

  function openSkill(skill: SkillSelection) {
    rememberDiscoverOrigin();
    setDiscoverRequest(undefined);
    setExternalSkill(skill);
    selectTab("discover");
  }

  function openDiscover(mode: "catalog" | "repository") {
    rememberDiscoverOrigin();
    setExternalSkill(undefined);
    setDiscoverRequest({ mode });
    selectTab("discover");
  }

  function rememberDiscoverOrigin() {
    if (view.tab === "discover") return;
    setOrigin({
      tab: view.tab, scroll: window.scrollY,
      control: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  }

  function returnToOrigin() {
    if (!origin) return;
    setExternalSkill(undefined);
    setDiscoverRequest(undefined);
    setOrigin(undefined);
    selectTab(origin.tab);
    requestAnimationFrame(() => {
      window.scrollTo({ top: origin.scroll, behavior: "instant" });
      if (origin.control?.isConnected) origin.control.focus({ preventScroll: true });
    });
  }

  const folder = folders.find((item) => item.uri === view.folderUri) ?? folders[0];

  function chooseTheme(value: string) {
    if (value !== "vscode" && value !== "light" && value !== "dark") return;
    setTheme(value);
    send({ type: "theme", mode: value });
  }

  function showUpdates(scope: "workspace" | "global") {
    setInstalledRoute({ scope, updatesOnly: true });
    selectTab("installed");
  }

  function openInstalled(scope: Scope, item?: InstalledSkill) {
    setOrigin(undefined);
    setInstalledRoute({ scope: scope.kind, updatesOnly: false, item });
    setView((previous) => ({ ...previous, tab: "installed", ...(scope.kind === "workspace" ? { folderUri: scope.folderUri } : {}) }));
    if (!item) requestAnimationFrame(() => document.getElementById("installed-heading")?.focus());
  }

  function invalidateInventory() {
    setInventoryEpoch((epoch) => epoch + 1);
  }

  function launchInstall(skills: SkillSelection[], onOutcomes?: InstallSession["onOutcomes"], fallbackFocus?: InstallSession["fallbackFocus"]) {
    setInstallation({
      skills, onOutcomes, fallbackFocus,
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  }

  function closeInstall() {
    const { trigger, fallbackFocus } = installation ?? {};
    setInstallation(undefined);
    requestAnimationFrame(() => {
      const target = trigger?.getClientRects().length && !trigger.matches(":disabled") ? trigger
        : fallbackFocus?.() ?? document.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]) h2[tabindex="-1"]');
      target?.focus({ preventScroll: true });
    });
  }

  return (
    <main className="manager"
      onPointerDownCapture={(event) => { event.currentTarget.dataset.inputMethod = "pointer"; }}
      onKeyDownCapture={(event) => { event.currentTarget.dataset.inputMethod = "keyboard"; }}>
      <header className="manager-header">
        <h1>Skills Manager</h1>
        <div className="manager-controls">
          <div className="manager-updates">
            {(["workspace", "global"] as const).map((scope) => counts[scope] > 0 && (
              <Button className="update-count" key={scope} variant="outline" size="sm" onClick={() => showUpdates(scope)}>
                {scope === "workspace" ? "Workspace" : "Global"} · {counts[scope]} {counts[scope] === 1 ? "update" : "updates"}
              </Button>
            ))}
          </div>
          <div className="manager-workspace">{folders.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button className="workspace-label" variant="outline" size="sm" aria-label="Choose workspace folder" />}>
                <span className="truncate">{folder?.name}</span><ChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={folder?.uri} onValueChange={(folderUri) => {
                  setCounts((old) => ({ ...old, workspace: 0 }));
                  setView((old) => ({ ...old, folderUri }));
                }}>
                  {folders.map((item) => (
                    <DropdownMenuRadioItem key={item.uri} value={item.uri} closeOnClick>
                      <span>{item.name}<small className="block max-w-75 truncate text-muted-foreground">{item.displayPath}</small></span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : <span className="workspace-label" title={folder?.displayPath}>{folder?.name ?? "No workspace open"}</span>}</div>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button className="manager-theme" variant="outline" size="sm" aria-label="Choose theme" />}>
              Theme: {theme === "vscode" ? "VS Code" : themeLabels[theme]}
              <ChevronDown data-icon="inline-end" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuRadioGroup value={theme} onValueChange={chooseTheme}>
                  {Object.entries(themeLabels).map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick>{label}</DropdownMenuRadioItem>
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
          <TabsIndicator />
        </TabsList>
        <TabsContent value="discover" keepMounted>
          <Discover active={view.tab === "discover"} origin={origin && {
            label: `Back to ${origin.tab === "recommendations" ? "recommendations" : tabLabels[origin.tab]}`, onBack: returnToOrigin,
          }} query={view.query} onQuery={(query) => setView((old) => ({ ...old, query }))}
            folders={folders} folder={folder} trusted={trusted} externalSkill={externalSkill} discoverRequest={discoverRequest}
            hostReady={hostReady} inventoryEpoch={inventoryEpoch} onInstall={launchInstall}
            onManageInstalled={(item) => openInstalled(item.scope, item)} />
        </TabsContent>
        <TabsContent value="installed" keepMounted>
          <Installed active={view.tab === "installed"} hostReady={hostReady} folder={folder} trusted={trusted} navigation={installedRoute}
            inventoryEpoch={inventoryEpoch} onCounts={setCounts} onCatalog={openSkill} onChange={invalidateInventory}
            onInstall={(skill) => launchInstall([skill])} />
        </TabsContent>
        <TabsContent value="saved" keepMounted>
          <Saved active={view.tab === "saved"} folder={folder} folders={folders} trusted={trusted}
            onCatalog={openSkill} onInstalled={invalidateInventory}
            onDiscover={() => openDiscover("catalog")} onAddRepository={() => openDiscover("repository")} />
        </TabsContent>
        <TabsContent value="recommendations" keepMounted>
          <Recommendations active={view.tab === "recommendations"} onCatalog={openSkill}
            onDiscover={() => openDiscover("catalog")} onInstallRepository={(repository, trigger) => {
              setInstallation({
                skills: [], repository, trigger,
                fallbackFocus: () => document.querySelector<HTMLElement>(`[data-repository-id="${CSS.escape(repository.id)}"]`)
                  ?? document.getElementById("recommendations-title"),
              });
            }} />
        </TabsContent>
      </Tabs>
      {installation && <InstallReview skills={installation.skills} repository={installation.repository} folders={folders} folder={folder} trusted={trusted}
        onClose={closeInstall} onInstalled={(outcomes) => {
          installation.onOutcomes?.(outcomes);
          invalidateInventory();
        }} onViewInstalled={(scope) => {
          setInstallation(undefined);
          openInstalled(scope);
        }} />}
    </main>
  );
}
