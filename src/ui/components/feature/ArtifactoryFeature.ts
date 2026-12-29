import type { SmallArtifact } from "src/domain/models/artifact/SmallArtifact";
import { BaseFeature } from "./BaseFeature";
import type { FullArtifact } from "src/domain/models/artifact/FullArtifact";
import type { ArtifactoryFilters } from "src/domain/models/artifact/ArtifactoryFilters";
import type { Repository } from "src/domain/repositories/Repository";
import type DB from "src/data/database/DB";
import { PackArtifactRepository } from "src/data/repositories/PackArtifactRepository";
import { getContentPackService } from "../content-pack/serviceRegistry";
import type DndStatblockPlugin from "src/main";
import { ArtifactorySidePanel } from "../sidepanel/ArtifactorySidePanel";
import type { BaseMdCodeBlockProcessor } from "../processor/BaseMdCodeBlockProcessor";
import { ArtifactoryMdCodeBlockProcessor } from "../processor/ArtifactoryMdCodeBlockProcessor";
import type { IUiEventListener } from "src/domain/listeners/ui_event_listener";
import type { BaseSidePanel } from "../sidepanel/BaseSidePanel";

export class ArtifactoryFeature extends BaseFeature<SmallArtifact, FullArtifact, ArtifactoryFilters> {

    createRepository(_database: DB): Repository<SmallArtifact, FullArtifact, ArtifactoryFilters> | null {
        return new PackArtifactRepository(() => getContentPackService(this.plugin));
    }

    createSidePanel(plugin: DndStatblockPlugin, repository: Repository<SmallArtifact, FullArtifact, ArtifactoryFilters>, uiEventListener: IUiEventListener): BaseSidePanel<SmallArtifact, FullArtifact, ArtifactoryFilters> | null {
        return new ArtifactorySidePanel(plugin, repository, uiEventListener);
    }

    createCodeBlockProcessor(): BaseMdCodeBlockProcessor<SmallArtifact, FullArtifact, ArtifactoryFilters> | null {
        return new ArtifactoryMdCodeBlockProcessor();
    }
}
