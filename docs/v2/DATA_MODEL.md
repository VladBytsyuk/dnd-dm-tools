# Доменные модели и связи

## Идентичность

Полный `EntityId` имеет вид `packId:localId`. Внутри пакета `localId` уникален среди всех типов, включая заметки и вложения. Компоненты состоят из строчных латинских букв, цифр, `.`, `_` и `-` и начинаются с буквы или цифры. `packId` содержит до 80 символов, `localId` до 96. Двоеточие разделяет компоненты. Сравнение точное.

```ts
type Ruleset = "2014" | "2024"
type EntityId = string // packId:localId

interface EntityRecord<K extends EntityKind> {
  entityId: EntityId
  kind: K
  name: { ru?: string; en?: string }
  source?: { name: string; code?: string; pages?: string; group?: { name: string; code: string }; homebrew?: boolean }
  data: PayloadByKind[K]
}
```

- Хотя бы одно название обязательно. Русский интерфейс показывает `ru` при наличии, иначе `en`.
- `packId` и `localId` в SQL выводятся из полного ID. При импорте его префикс обязан совпадать с `packId` манифеста. Редакция выводится из пакета.
- ID сохраняется при переименовании, обновлении, сохранении черновика и повторном импорте. UI и MCP генерируют `localId` новой записи один раз. Сборщик может назначать читаемые стабильные `localId`.
- Копирование создаёт новый полный ID. При сборке пакета связи между копиями переназначаются, остальные сохраняют цели. Перенос с удалением исходника эквивалентен копированию и явному удалению. Ссылки на удалённый исходник сохраняют его ID до исправления.
- `entityRevision` — непрозрачная ревизия локальной записи для оптимистичного обновления и MCP. Хранится в БД и сохраняется при публикации файла, если содержимое сущности то же.
- `canonicalId`, псевдонимы TTG, URL как ключ, числовые ID старых DAO и поле совместимости редакций отсутствуют в контракте v1.

Каждый реализованный `kind` имеет строгую Zod-схему. [Схема записи](schemas/pack-entity-v1.schema.json) проверяет оболочку и типизированные `data` для `spell`, `feat`, `equipment`, `weapon`, `armor`, `scene`, `note`, `track` и `asset`. Остальные типы ниже описывают последующие этапы. Валидация пакета дополнительно проверяет уникальность, префиксы, граф ссылок и соответствие вложений. JSON Schema манифеста и записей генерируется из Zod командой `node scripts/generate-pack-schemas.mjs`. Проверка актуальности выполняется с флагом `--check`.

## Справочники

Базой служат [действующие доменные модели](../../src/domain/models) и данные, которые используют редакторы. `name` и `source` находятся в оболочке. Описания, таблицы и другие данные действующих редакторов сохраняются. Типизированная связь принимает `EntityId`, отображаемая подпись может оставаться отдельным полем. Поля с TTG URL и произвольным HTML заменяются следующим контрактом.

| Тип | Сохраняемые данные и связи |
| --- | --- |
| `monster` | Тип, размер, КД, HP, характеристики, скорость, чувства, навыки, иммунитеты, CR, действия и легендарные действия. `armorIds`, ссылки на состояния и `imageIds` указывают на сущности. Действие содержит текст/число, при необходимости `entityId` или `weaponId`. Доменные метки без карточки могут оставаться текстом. |
| `spell` | Уровень, школа, тип, компоненты, время, дальность, длительность, ритуал, концентрация, описание и усиление. `classes?` и `subclasses?` — упорядоченные массивы `{ entityId, label?, icon?, class? }` для связей с классами и подклассами. Повтор связи может иметь собственную подпись. |
| `weapon` | Тип, урон, цена, вес, дальность, описание и свойства. Свойство имеет имя, описание и опциональную ссылку `ruleId`. Мастерство оружия хранится структурированно при использовании в UI. |
| `armor` | Тип, КД, цена, вес, требования, помеха, время надевания и описание. |
| `equipment` | Категории, цена, вес и описание. |
| `magic-item` | Тип, редкость, настройка, цена и описание. `baseItemIds` может указывать на оружие, доспехи или снаряжение. `imageIds` ссылается на вложения. |
| `background` | Навыки, инструменты, языки, снаряжение, золото, описания и таблицы. Ссылки на снаряжение и черты типизированы. Редакционные различия моделируются там, где их использует плагин. |
| `feat` | Требования, описание и опциональные структурированные связи. |
| `class` | Кость хитов, описание и используемая UI прогрессия. Список подклассов выводится из отношения родителя. |
| `subclass` | Обязательный `parentId` на `class`, свойства и прогрессия подкласса. |
| `race` | Тип, размер, скорость, языки, способности, навыки и разделы описания. `imageId` ссылается на изображение. Список подрас выводится из отношения родителя. |
| `subrace` | Обязательный `parentId` на `race` и собственные поля подрасы. |
| `rule-group` | Раздел экрана мастера с порядком, описанием и опциональным `parentId` на `rule-group`. Текущие групповые записи `DmScreenItem` отображаются в этот тип. |
| `rule` | Текст правила, порядок, опциональные `groupId` и значок. |
| `condition` | Текст, порядок, опциональный `groupId` и семантический `code` известного состояния в трекере/Owlbear. Карточка состояния имеет собственный ID независимо от кода. |

Иерархия родителей ациклична. Редакция дочерней карточки совпадает с редакцией родителя. Для правил и описаний используется Markdown. HTML исходных материалов приводится к данным или Markdown перед сборкой. Рендер проверяет ссылки и встраивания и не исполняет скрипты из пакетов.

`Small` — проекция `Full` для списка. Она содержит тот же ID, отображаемое имя и поля действующих фильтров. Форматы урона, цены, КД, CR и компонентов переиспользуются, где подходят. Авторы пакета хранят только Full. Структурированные поля и повторяющиеся значения отображаются на типизированные колонки и дочерние таблицы. Full и Small собираются адаптерами из этих строк. См. [схему БД и правила фильтрации](DATABASE.md#поиск-и-фильтры).

## Приключения, встречи и медиа

Знак `?` означает необязательное поле, `[]` — упорядоченный массив. Все межсущностные поля используют полный `EntityId`. [Схема payload](schemas/pack-campaign-payloads-v1.schema.json) генерируется из тех же схем Zod, что и схема сущностей. Правила уникальности и типа цели проверяются по всему набору записей.

| Тип | Поля `data` |
| --- | --- |
| `adventure` | `description?`, `campaignName?`, `noteId?` → `note`, `playlistId?` → `playlist`, `scenes: { sceneId, x, y }[]`, `links: { edgeId, fromSceneId, toSceneId, fromSide?, toSide? }[]`. Позиции конечные, стороны `left/right/top/bottom`, оба конца ребра входят в список сцен приключения. |
| `scene` | `description?`, `campaignName?`, `noteId?` → `note`, `trackId?` → `track`, `encounterIds: EntityId[]` → `encounter`. Принадлежность к приключениям выводится по их ссылкам. |
| `playlist` | `atmosphere?`, `items: { itemId, trackId }[]`, где `trackId` указывает на `track`. Трек может повторяться в разных позициях. |
| `track` | `atmosphere?`, `normalAudioId?`, `combatAudioId?` → `asset` с типом аудио, `loop: boolean`. |
| `asset` | `fileName` для отображения, `mediaType`, `byteLength`. Байты лежат в секции вложения пакета или в отдельном локальном файле правки. Аудио, картинки и прочие вложения имеют одинаковый контракт. |
| `note` | `markdown: string`. Ссылки и встраивания используют `dnd:<entityId>` с необязательным фрагментом заголовка или блока. При создании из заметки Obsidian ссылки на выбранные заметки и копируемые вложения преобразуются в ID. Неперенесённая локальная ссылка показывается в предпросмотре сборки. |
| `encounter` | `participants: EncounterParticipant[]`, `round?`, `activeParticipantId?`, `noteId?`. Раунд и активный участник нужны для сохранённого снимка боя. В шаблоне могут отсутствовать. |
| `character-sheet` | `tags`, `character` с типизированными данными `CharacterData`, опциональные портрет, настройки блоков, метаданные исходной редакции и версии, ссылки на классы, подклассы, расу, подрасу, предысторию, заклинания, предметы и состояния. `externalLssId?` хранит ссылку на внешний лист. Для внешней карточки без локального снимка достаточно базовых метаданных и `externalLssId`. |

`EncounterParticipant` хранит `participantId`, имя, сторону, инициативу и модификатор, КД, восприятие, HP, признак гибели, состояния, ресурсы, ячейки и концентрацию. `monsterId?`, `characterSheetId?`, `imageId?` и `conditions[].conditionId` указывают на пакетные сущности. Имя и характеристики участника служат снимком, поэтому встреча остаётся читаемой при недоступности исходной карточки. `participantId` уникален внутри встречи и используется для хода и связи с токеном. `owlbearItemId` хранится в локальном состоянии сессии.

`edgeId`, `itemId`, `participantId` и ID ресурса участника принадлежат объемлющей записи. Отдельная сущность получает полный `EntityId`. Проигрыватель, раскладка интерфейса, журнал MCP и параметры подключений относятся к состоянию установки. Сохранённые пользователем игровые сущности доступны для упаковки.

## Границы с текущим кодом

| Текущий код | Изменение для 2.0 |
| --- | --- |
| [Действующие доменные модели](../../src/domain/models) и прототип `e2f6323` в старой ветке | Ввести новые схемы с составным ID. Прототип можно использовать как справочный материал при переносе полезной нагрузки. |
| [MediaState](../../src/domain/models/media/MediaState.ts) и [MediaSnapshot](../../src/domain/models/media/MediaSnapshot.ts) | Переиспользовать граф и обход связанных объектов. Преобразовать `notePath` и `AudioAsset.path` в ссылки по ID и переносимые байты. |
| [EncounterParticipant](../../src/domain/models/encounter/EncounterParticipant.ts) | Заменить URL карточек и состояний полными ID. Развести ID сущности, участника и токена. |
| [CharacterSheet](../../src/domain/models/character/CharacterSheet.ts) | Использовать типизированный объект вместо вложенной JSON-строки. Для LSS отделить внешний ID от ID сущности. |
| [DmScreenItem](../../src/domain/models/dm_screen/DmScreenItem.ts) | Заменить `parentUrl` связью с разделом. Сохранять порядок и иерархию через ссылки. |

Перед завершением этапа моделей сверить каждый записываемый через UI и MCP тип с этой матрицей. Новый пользовательский объект, который можно сохранить или использовать в кампании, должен получить конкретный тип и схему до выпуска.


## Исходная матрица этапа 0

Снимок кода и документации: `ece80e3b18aa5e760e1f34a2388658b7d05a0eb0` (`origin/feature/version-2.0`). Рабочее дерево при начале сверки было чистым. Таблицы 2.0 ниже — проект [DDL](schemas/database-v2.sql), не существующее runtime-хранилище. Для всех строк проверка переноса означает заполненный пример, импорт, чтение, правку, сохранение и сравнение повторного экспорта по [аудиту](DATABASE_FIELD_AUDIT.md#проверка-перед-переводом-репозиториев).

Обозначения: **каталог 1.x** — общая SQL.js БД `DB`, Small/Full DAO, `SeedStore` и bundled seed; чтение полного объекта через репозиторий, при отсутствии — TTG, запись через `putItem` и SQL stores. UI — соответствующие Feature, SidePanel, редактор и Markdown processor; MCP — только перечисленные в `McpEntitySchemas.ts` типы. Все каталоги используют собственные DAO и репозитории с именами из таблицы; ссылки на конкретный код: [фабрики](../../src/data/repositories/factories.ts), [seed](../../src/data/services/seedServices.ts), [MCP](../../src/data/mcp/McpEntitySchemas.ts). Наличие редактора или MCP не означает готовности импорта пакета.

| Тип 2.0 | Модель и текущее хранилище | Чтение / запись и потребители | Будущие таблицы |
| --- | --- | --- | --- |
| monster | `SmallMonster`/`FullMonster`; каталог 1.x | `BestiaryRepository` / `putItem`; UI, Markdown, выбор существа, трекер, MCP | `entities`, `monsters`, `monster_*`, `entity_refs` |
| spell | `SmallSpell`/`FullSpell`; каталог 1.x | `SpellbookRepository` / `putItem`; UI, Markdown, выбор заклинания, MCP | `entities`, `spells`, `entity_refs` |
| weapon | `SmallWeapon`/`FullWeapon`; каталог 1.x | `ArsenalRepository` / `putItem`; UI, Markdown, MCP | `entities`, `weapons`, `weapon_properties`, `entity_refs` |
| armor | `SmallArmor`/`FullArmor`; каталог 1.x | `ArmoryRepository` / `putItem`; UI, Markdown, MCP | `entities`, `armor`, `entity_refs` |
| equipment | `SmallItem`/`FullItem`; каталог 1.x | `EquipmentRepository` / `putItem`; UI, Markdown, MCP | `entities`, `equipment`, `equipment_categories`, `entity_refs` |
| magic-item | `SmallArtifact`/`FullArtifact`; каталог 1.x | `ArtifactoryRepository` / `putItem`; UI, Markdown, MCP | `entities`, `magic_items`, `magic_item_options`, `entity_refs` |
| background | `SmallBackground`/`FullBackground`; каталог 1.x, TTG HTML | `BackgroundRepository` / `putItem`; UI, Markdown, MCP | `entities`, `backgrounds`, `background_grants`, `background_tables`, `background_table_cells`, `entity_refs` |
| feat | `SmallFeat`/`FullFeat`; каталог 1.x | `FeatsRepository` / `putItem`; UI, Markdown, MCP | `entities`, `feats`, `entity_refs` |
| class / subclass | `SmallClass`/`FullClass`, архетип в той же модели; каталог 1.x, TTG HTML | `ClassesRepository` / `putItem`; UI и Markdown, ссылки заклинаний; текущий MCP не поддерживает | `entities`, `classes`, `subclasses`, `class_features`, `subclass_features`, `entity_refs` |
| race / subrace | `SmallRace`/`FullRace`, дерево подрас; каталог 1.x | `RacesRepository` / `putItem`; UI, Markdown, MCP | `entities`, `races`, `subraces`, `race_traits`, `subrace_traits`, `entity_refs` |
| rule-group / rule / condition | `DmScreenItem`; seed и `DmScreenGroupSqlTableDao` в БД 1.x, описание TTG | `DmScreenRepository` / store; экран мастера, Markdown и состояния трекера; текущий MCP не поддерживает | `entities`, `rule_groups`, `rules`, `conditions`, `entity_refs` |
| adventure | `Adventure`; `media_entities` в БД 1.x | `MediaStore` / `MediaSqlDao.write`; панели медиа, редактор графа, Markdown snapshot, MCP | `entities`, `adventures`, `adventure_scenes`, `adventure_edges`, `entity_refs` |
| scene | `MediaScene`; `media_entities` 1.x | `MediaStore` / `MediaSqlDao.write`; панели и граф, Markdown snapshot, MCP | `entities`, `scenes`, `entity_refs` |
| playlist | `Playlist`, `PlaylistItem`; `media_entities` 1.x | `MediaStore` / `MediaSqlDao.write`; проигрыватель, панели, Markdown snapshot, MCP | `entities`, `playlists`, `playlist_items`, `entity_refs` |
| track | `MediaTrack`; `media_entities` 1.x | `MediaStore` / `MediaSqlDao.write`; проигрыватель, сцены, Markdown snapshot, MCP | `entities`, `tracks`, `entity_refs` |
| asset | `AudioAsset`; метаданные в `media_state` БД 1.x, байты в Vault; изображения также через пути/URL | `MediaStore`, Vault / редактирование медиа и файлы Vault; проигрыватель, карточки, MCP list audio; отдельной пакетной сущности пока нет | `entities`, `assets`, `draft_assets`, `entity_refs` |
| note | файл Markdown в Vault, отдельной пакетной модели нет | Obsidian Vault / редактор Obsidian; `notePath` сцен и приключений, `note_link_processor`; MCP пакетные заметки не поддерживает | `entities`, `notes`, `entity_refs` |
| encounter | `Encounter`, `EncounterParticipant`; активный `EncounterManager` в памяти, сохранённый YAML-блок в заметке | трекер / команда вставки блока `encounter`; Markdown processor, бестиарий, состояния, Owlbear; отдельного SQL-репозитория и MCP нет | `entities`, `encounters`, `encounter_participants`, `encounter_participant_values`, `encounter_participant_conditions`, `entity_refs` |
| character-sheet | `SmallCharacterSheet`/`FullCharacterSheet`, `CharacterData`; `CharacterSheetSqlTableDao` в БД 1.x, внешний LSS | `CharacterSheetRepository` / `putItem`, загрузка LSS; UI, Markdown, трекер; MCP не поддерживает | `entities`, `character_sheets`, `character_*`, `entity_refs` |

Границы: `MediaSqlDao` сохраняет JSON записей и метаданные, а не байты аудио. Markdown-блоки `track`, `playlist`, `scene`, `adventure` несут `MediaSnapshot` с путями; блок `encounter` — YAML-снимок, не пакетную ссылку. Ссылки заметок сейчас распознают `dnd:/…`, тогда как контракт 2.0 использует `dnd:<entityId>`. Активный трекер, настройки, избранное, журнал MCP и состояние проигрывателя не являются автоматически пакетными сущностями; для избранного и MCP в DDL предусмотрены локальные `favorites` и `mcp_operations`. MCP сейчас поддерживает девять видов справочников и четыре медиа-вида, но не классы, экран мастера, встречи, листы, заметки или отдельные вложения.

Справочные Small seed импортируются через `src/assets/data`, `seedServices` и `DatabaseSeedOrchestrator`. При чтении Full `SimpleRepository` сначала использует SQL, затем `TtgService`; классы и предыстории дополнительно получают HTML, расы — дерево, экран мастера — описание через TTG. Эти пути, кэши Full и пользовательские записи совместно используют `DB` 1.x. Удаление TTG и изоляция новой БД — задачи последующих этапов.
