import type { SmallRace } from "src/domain/models/race/SmallRace";
import { BaseFeature, type FeatureCommand } from "./BaseFeature";
import type { FullRace } from "src/domain/models/race/FullRace";
import type { RaceFilters } from "src/domain/models/race/RaceFilters";
import type DB from "src/data/database/DB";
import type { Repository } from "src/domain/repositories/Repository";
import { PackRaceRepository } from "src/data/repositories/PackRaceRepository";
import { getContentPackService } from "../content-pack/serviceRegistry";
import type DndStatblockPlugin from "src/main";
import { RaceSidePanel } from "../sidepanel/RaceSidePanel";
import type { BaseMdCodeBlockProcessor } from "../processor/BaseMdCodeBlockProcessor";
import { RaceMdCodeBlockProcessor } from "../processor/RaceMdCodeBlockProcessor";
import type { IUiEventListener } from "../../../domain/listeners/ui_event_listener";
import type { BaseSidePanel } from "../sidepanel/BaseSidePanel";

export class RaceFeature extends BaseFeature<SmallRace, FullRace, RaceFilters> {

    createRepository(_database: DB): Repository<SmallRace, FullRace, RaceFilters> {
        return new PackRaceRepository(() => getContentPackService(this.plugin));
    }

    createSidePanel(plugin: DndStatblockPlugin, repository: Repository<SmallRace, FullRace, RaceFilters>, uiEventListener: IUiEventListener): BaseSidePanel<SmallRace, FullRace, RaceFilters> {
        return new RaceSidePanel(plugin, repository, uiEventListener);
    }

    createCodeBlockProcessor(): BaseMdCodeBlockProcessor<SmallRace, FullRace, RaceFilters> {
        return new RaceMdCodeBlockProcessor();
    }

    getCommands(): FeatureCommand[] {
        return [];
    }
}
