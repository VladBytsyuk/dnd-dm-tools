import type { SmallFeat } from "src/domain/models/feat/SmallFeat";
import { BaseFeature } from "./BaseFeature";
import type { FullFeat } from "src/domain/models/feat/FullFeat";
import type { FeatsFilters } from "src/domain/models/feat/FeatsFilters";
import type DB from "src/data/database/DB";
import type { Repository } from "src/domain/repositories/Repository";
import { PackFeatRepository } from "src/data/repositories/PackFeatRepository";
import { getContentPackService } from "../content-pack/serviceRegistry";
import type { IUiEventListener } from "src/domain/listeners/ui_event_listener";
import type DndStatblockPlugin from "src/main";
import type { BaseSidePanel } from "../sidepanel/BaseSidePanel";
import { FeatsSidePanel } from "../sidepanel/FeatsSidePanel";
import type { BaseMdCodeBlockProcessor } from "../processor/BaseMdCodeBlockProcessor";
import { FeatMdCodeBlockProcessor } from "../processor/FeatMdCodeBlockProcessor";

export class FeatFeature extends BaseFeature<SmallFeat, FullFeat, FeatsFilters> {

    createRepository(_database: DB): Repository<SmallFeat, FullFeat, FeatsFilters> {
        return new PackFeatRepository(() => getContentPackService(this.plugin));
    }

    createSidePanel(plugin: DndStatblockPlugin, repository: Repository<SmallFeat, FullFeat, FeatsFilters>, uiEventListener: IUiEventListener): BaseSidePanel<SmallFeat, FullFeat, FeatsFilters> {
        return new FeatsSidePanel(plugin, repository, uiEventListener);
    }

    createCodeBlockProcessor(): BaseMdCodeBlockProcessor<SmallFeat, FullFeat, FeatsFilters> {
        return new FeatMdCodeBlockProcessor();
    }
}
