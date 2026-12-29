import type DB from "src/data/database/DB";
import type { DmScreenItem } from "src/domain/models/dm_screen/DmScreenItem";
import type { Repository } from "src/domain/repositories/Repository";
import { BaseFeature } from "./BaseFeature";
import { PackDmScreenRepository } from "src/data/repositories/PackDmScreenRepository";
import { getContentPackService } from "../content-pack/serviceRegistry";
import type DndStatblockPlugin from "src/main";
import { DmScreenSidePanel } from "../sidepanel/DmScreenSidePanel";
import type { BaseMdCodeBlockProcessor } from "../processor/BaseMdCodeBlockProcessor";
import { DmScreenMdCodeBlockProcessor } from "../processor/DmScreenMdCodeBlockProcessor";
import type { IUiEventListener } from "../../../domain/listeners/ui_event_listener";
import type { BaseSidePanel } from "../sidepanel/BaseSidePanel";

export class DmScreenFeature extends BaseFeature<DmScreenItem, DmScreenItem, any> {

    createRepository(_database: DB): Repository<DmScreenItem, DmScreenItem, any> {
        return new PackDmScreenRepository(() => getContentPackService(this.plugin));
    }

    createSidePanel(plugin: DndStatblockPlugin, repository: Repository<DmScreenItem, DmScreenItem, any>, uiEventListener: IUiEventListener): BaseSidePanel<any, any, any> {
        return new DmScreenSidePanel(plugin, repository, uiEventListener);
    }

    createCodeBlockProcessor(): BaseMdCodeBlockProcessor<DmScreenItem, DmScreenItem, any> {
        return new DmScreenMdCodeBlockProcessor();
    }
}
