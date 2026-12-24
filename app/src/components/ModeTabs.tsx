import { Activity, Bookmark, Layers, Sliders, SlidersVertical } from 'lucide-react';

export type ActiveTab = 'basic' | 'advanced' | 'expert' | 'mixer' | 'presets';

export interface ModeTabsProps {
  readonly activeTab: ActiveTab;
  readonly onSelectTab: (tab: ActiveTab) => void;
}

const TAB_ITEMS: readonly { id: ActiveTab; label: string; icon: typeof Sliders }[] = [
  { id: 'basic', label: 'Basic', icon: Sliders },
  { id: 'advanced', label: '10-Band', icon: SlidersVertical },
  { id: 'expert', label: 'Expert', icon: Activity },
  { id: 'mixer', label: 'Mixer', icon: Layers },
  { id: 'presets', label: 'Presets', icon: Bookmark },
];

export function ModeTabs({ activeTab, onSelectTab }: ModeTabsProps) {
  return (
    <nav className="mode-tabs" role="tablist" aria-label="Equalizer views">
      {TAB_ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`mode-tab ${isActive ? 'mode-tab--active' : ''}`}
            onClick={() => onSelectTab(id)}
          >
            <Icon size={13} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
