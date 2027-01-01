# Сверка полей доменных моделей с проектом SQLite

Сверка выполнена по моделям из `src/domain/models` и [SQL-схеме](schemas/database-v2.sql). Для Full-моделей учтены унаследованные поля Small и BaseItem. Связанные структуры проверены по их определениям. Карты справочников этапа 4 и кампаний этапа 5 приведены ниже. Наличие таблицы и прохождение DDL сами по себе не доказывают сохранение всех значений в интерфейсе.

## Общие поля

| Поля моделей | Отображение и пробелы |
| --- | --- |
| `BaseItem.name.rus/eng`, ID | `entities.name_ru/name_en`, ключ `(pack_id, local_id)`. URL карточки и старый числовой ключ заменяются полным ID. `origin` описывает старый механизм загрузки. |
| `source.shortName/name/group/homebrew` | `sources.code/name` и связь с сущностью есть. Индивидуальные имя и код группы, страницы и признак homebrew находятся в `entities.source_group_name/source_group_code/source_pages/source_homebrew`. Признак homebrew самой карточки, где он есть, проверять отдельно от источника. |
| `Type.name/order` | Имя обычно попадает в колонку типа. Порядок сохраняется в соответствующих `*_type_order` или `type_order`, если предусмотрен схемой типа. |
| URL вложений, родителей и ссылок | Требуют преобразования в ID и строки отношений. Если у ссылки есть самостоятельная подпись, значок или дополнительный текст, одного ID недостаточно. |

## Справочники

| Исходная модель | Поля с отображением | Нужна доработка или решение |
| --- | --- | --- |
| `FullSpell` | Уровень, школа, дополнительный тип, компоненты V/S/M, дальность, время, длительность, ритуал, концентрация, описание, усиление, ссылки на классы и подклассы. | `Class.icon/class` и самостоятельная подпись связи при отсутствии цели. Числовой ID и URL заменяются. |
| `FullMonster` | Тип, размер в общем виде, CR, опыт, КД, HP, бонус мастерства, характеристики, скорости, навыки и спасброски, категории иммунитетов, языков и окружения, действия и описание. | Указанные вложенные поля и раздельные роли ссылок действий отображены в карте этапа 4 ниже. Проверять сохранность при правке карточки отдельно от обратимости SQL. |
| `FullWeapon` | `weapons.weapon_type/weapon_type_order`, `damage_dice/damage_type`, `price_text`, `weight_lb`, `special`, `description`, `homebrew`; свойства в `weapon_properties` по позиции, включая `distance`. | URL свойства заменяется полным ID в `entity_refs` с ролью `weapon.property`; разрешение цели требует переноса правил. |
| `FullArmor` | `armor.armor_type/armor_type_order`, `price_text`, `ac_text`, `strength_requirement`, `stealth_disadvantage`, `weight_lb`, `description`, `donning_time`. | Текст КД и длительности сохраняется без числового преобразования. |
| `FullItem` | Цена — `equipment.price_text`, вес — `weight_lb`, описание — `description`, homebrew карточки — `homebrew`; категории в `equipment_categories.category` с порядком в `position`. | Дубликаты и пустые категории сохраняются; нулевая масса отличается от отсутствующей. |
| `FullArtifact` | Тип, цена, описание, редкость в одном поле, необходимость настройки, DMG/XGE-цены, варианты настройки и связи с картинками и базовыми предметами. | Отдельные поля редкости, порядок типа, homebrew и подписи `detailType[].name/type` отображены в карте этапа 4 ниже. |
| `FullBackground` | Навыки и снаряжение в строках выдачи, владение инструментами, золото, язык, умение, персонализация, заголовки и ячейки таблиц. | Homebrew, тип таблицы и `associatedMarkdown` отображены в карте этапа 4 ниже; преобразование старого HTML в Markdown требует отдельной миграции. |
| `FullFeat` | Требования и описание в `feats.prerequisite_text/description`, homebrew карточки — в `feats.homebrew`; source.homebrew хранится отдельно в `entities.source_homebrew`. | Ссылки в тексте извлекаются из Markdown. |
| `FullClass` | Кость хитов, тип архетипа, связь с родителем и структурированная прогрессия. | `dice` сохраняется текстом в `dice_text`; `isArchetype` выражается kind `class/subclass`. Содержимое пакета `content` хранится как Markdown в `description`; преобразование старого `associatedHtml` относится к миграции. |
| `FullRace` | Размер, тип, изображение по ссылке, скорости, навыки, способности, дополнительные разделы, подрасы через обратную связь. | `group`, ключ и краткое имя способности, порядок типа и `speed.additional` отображены в карте этапа 4 ниже. Преобразование старых HTML-разделов требует отдельной миграции. |
| `DmScreenItem` | Порядок, описание, значок, источник, связь с разделом, дети через обратную связь. | Текстовая группа и ссылка на родительский раздел хранятся отдельно; роли описаны в карте этапа 4 ниже. |

## Кампании, встречи и листы

| Поле | Таблицы и колонки |
| --- | --- |
| `adventure.data.description/campaignName`, `scene.data.campaignName` | `adventures.description/campaign_name`, `scenes.campaign_name`. Старый `notePath` в сцене или приключении преобразуется в `noteId`. |
| Сцены приключения | `adventure_scenes.scene_pack_id/scene_local_id`, `position/x/y`. Порядок считывается из `position`. |
| Рёбра приключения | `adventure_edges.edge_id/position/from_pack_id/from_local_id/to_pack_id/to_local_id/from_side/to_side`. Составные внешние ключи проверяют принадлежность обоих концов графу. |
| Плейлист и треки | `playlists.atmosphere`, `playlist_items.item_id/position/track_pack_id/track_local_id`. Разные элементы могут ссылаться на один трек. `tracks.atmosphere/loop` и роли `track.normal-audio`, `track.combat-audio` сохраняют варианты воспроизведения. Старый `AudioAsset.alias` становится именем вложения. |
| `encounter.data.round/activeParticipantId` | `encounters.round/active_participant_id`. Активный ID проверяется среди участников. |
| Участники | `encounter_participants.participant_id/position/name/side/initiative/initiative_modifier/armor_class/passive_perception/hp_current/hp_temporary/hp_max/is_dead/concentrating/color_hex`. `has_spell_slots` и `has_resources` отличают отсутствующий массив от пустого. |
| Состояния, ячейки и ресурсы встречи | `encounter_participant_conditions.condition_pack_id/condition_local_id/expires_on_round/position`; `encounter_participant_values.category/value_id/position/label/current_value/maximum`. Для ячейки `value_id` — уровень. Для ресурса — его стабильный ID. `current_value` содержит число использований. |
| Ссылки кампании | Полные ID из `entity_refs` для `adventure.note/playlist`, `scene.note/track/encounter`, `encounter.note/monster/character-sheet/image`, ссылок листа и Markdown. `entity_link_targets` читает членство в графе, треки плейлиста и состояния участников из дочерних таблиц. Концы рёбер проверяются через членство сцены в том же графе. |
| Снимок листа и метаданные | `character_tags.tag/position`, `character_sheets.external_lss_id`. `character_snapshot_nodes` хранит тип каждого узла, родителя, имя свойства или позицию, скалярное значение. Вложенные поля сверяются со строгой схемой `characterDataSchema` при записи и сборке листа. |
| Поля листа для SQL-запросов | `character_sheets` проецирует уровень, игрока, числовой опыт, КД, мастерство, HP, инициативу, восприятие, предысторию и расу. `character_classes` содержит позицию, имена класса и подкласса, уровень и ID связей; `character_stats` — характеристики, спасброски и навыки; `character_text_sections` — видимый текст, редакторский ID и флаг скрытия; `character_resources` — кости хитов, уровни слотов и слот договора. Точное строковое представление опыта, вложенный текст и слоты восстанавливаются из снимка. |
| Вложенные данные листа | Классы, физические данные, опыт, характеристики, спасброски, навыки, витальность, кости хитов, смертельные спасброски, настройки предметов, оружие и источники урона, экипировка, монеты, текст и разметка редактора, заклинания, подготовка, ячейки, владения, бонусы, ресурсы, состояния, аватар и настройки блоков сохраняются в дереве. Открытые словари унаследованного формата, атрибуты редактора и конфигурация заклинаний допускают только JSON-значения. Дерево хранит пустые массивы и объекты, `null`, `0` и `false` отдельно от отсутствующих полей, а SQL-проекции вычисляются при записи. |

Текущее состояние трекера включается в пакет при явном выборе боя. Громкость, активная сцена, размещение панелей, настройки интеграций и `owlbearItemId` остаются в локальной установке. Служебные URL старых карточек используются для разрешения в полный ID. Если старая ссылка недоступна, предпросмотр показывает пропуск, а снимок боя сохраняет имя и характеристики участника.

## Проверка перед переводом репозиториев

Для каждого типа согласовать карту полей с точным выражением SQL и статусом преобразования. Проверить заполненный пример по цепочке `.dndpack → SQLite → .dndpack`. Сравнивать вложенные значения, ссылки, порядок повторяющихся элементов и различие между отсутствующим, пустым и нулевым значением. Для осознанно выведенных из пакета полей проверить их замену или локальное хранение. До этого сверку нельзя считать доказательством обратимости.


## Первый сквозной пример: критерии приёмки этапов 1–2

Сквозные проверки пяти типов находятся в `test/data/content-pack/service.test.ts`. Пункты о переносе 1.x и типах вне этого набора остаются критериями для следующих этапов. Сравнивать семантические значения исходного и повторно импортированного пакета, а не бинарное представление контейнера; проверять также после перезапуска и в чистом профиле. Для каждой сущности сравнить полный ID, kind, оба имени и все присутствующие поля source (включая страницы), различая отсутствие, пустую строку, `false` и `0`. Преобразования старого ID/URL, HTML и путей фиксировать отдельно с диагностикой неразрешённых целей.

- **Заклинание:** `level`, `school`, `additionalType`, V/S/M (включая текст материала), `time`, `range`, `duration`, `concentration`, `ritual`, `description`, `upper`; упорядоченные связи классов и подклассов с полными ID и самостоятельными подписями. Проверить классы из другого пакета, одинаковые local ID в разных пакетах, отсутствующую зависимость и восстановление после её подключения. В пакете `Class.name/icon/class` отображаются в `label/icon/class` каждого элемента `classes` или `subclasses`. `Class.url` требует разрешения в полный `entityId` при миграции. `Source.shortName` и `Source.group.shortName` отображаются в `source.code` и `source.group.code`, название группы и `source.homebrew` сохраняются.
- **Сцена и заметка:** ID, имена, source и `description` сцены, `noteId`, `trackId`, упорядоченные `encounterIds`; у заметки — полный текст Markdown, включая Unicode, переносы строк, подписи, `dnd:<entityId>` ссылки и встраивания. Проверить внутреннюю ссылку, внешнюю зависимость и вложение; после переноса в Vault с другой раскладкой ссылки разрешаются без исходных путей. `MediaScene.campaignName` сохраняется как необязательное поле `scene.data.campaignName`. SQL-отображение приведено в карте ниже.
- **Трек и вложения:** ID, имена, source, `atmosphere`, `loop`, раздельные `normalAudioId` и `combatAudioId`; у каждого asset — `fileName`, `mediaType`, `byteLength` и точные байты. Сравнить байты до импорта и после экспорта, включая повторное использование вложения и отсутствие исходного файла Vault; `AudioAsset.alias` отображается в имя сущности, а по `path` при миграции читаются байты для секции вложения. Проверить пустую необязательную аудиосвязь и воспроизведение обоих вариантов.
- **Связанные порядки:** сохранить порядок `classes`, `subclasses`, `encounterIds`, позиций плейлиста (включая повтор трека и `itemId`), сцен и рёбер приключения, идентификаторы рёбер, концы, стороны и координаты. Проверить два и более элемента, перестановку и повтор; в версии 3 порядок рёбер хранится в `adventure_edges.position`. Порядок ссылок должен извлекаться по `ordinal`, а не случайному порядку SQL.
- **Цикл и ошибки:** импортировать `.dndpack` → SQLite, прочитать и сравнить поля/ссылки/байты, внести локальную правку, перезапустить, явно сохранить и экспортировать, импортировать в чистый профиль и сравнить снова. Проверить отсутствие, пустоту и ноль; дубликаты ID, неправильный тип цели, отсутствующие или повреждённые байты и недоступную зависимость должны давать согласованную диагностику без молчаливой потери. Исходный пакет до явного сохранения не меняется.

При переносе старого `MediaScene` отсутствующий список `encounterIds` восстанавливается как пустой массив.

## Обратимая карта SQL для пяти типов

Карта соответствует схеме пакета этапа 1 и SQL-проекции `src/data/content-pack/rows.ts`. Составной ключ `(pack_id, local_id)` восстанавливает полный ID соединением через `:`. Для необязательных значений SQL `NULL` означает отсутствие. Пустой текст и ноль остаются самостоятельными значениями, булевы поля восстанавливаются из `0` и `1`.

| Поле пакета | Хранение и восстановление |
| --- | --- |
| `entityId`, `kind`, `name.ru`, `name.en` | `entities.pack_id/local_id`, `kind`, `name_ru`, `name_en`. Ключи поиска вычисляются из имён. `revision` относится к локальному редактированию. |
| `source.name`, `source.code` | `sources.name`, `code` по ключу `entities.pack_id/source_id`. Без `source_id` объект `source` отсутствует. |
| `source.pages`, `source.group.name`, `source.group.code`, `source.homebrew` | `entities.source_pages`, `source_group_name`, `source_group_code`, `source_homebrew`. Отсутствующая группа представлена парой NULL, а два пустых значения остаются группой. Одинаковые название и код источников не объединяют индивидуальные поля сущностей. |
| `spell.data.level/school/additionalType` | `spells.level/school/additional_type`. |
| `spell.data.components.v/s/m` | `spells.verbal/somatic/material`. Объект `components` восстанавливается и при отсутствии всех компонентов. |
| `spell.data.time/range/duration/concentration/ritual/description/upper` | `spells.casting_time/range_text/duration/concentration/ritual/description/higher_levels`. |
| `spell.data.classes[]/subclasses[]` | `spells.has_classes/has_subclasses` различают отсутствующий и пустой массив. `entity_refs` с ролями `spell.class` и `spell.subclass` хранит `entityId` в целевой паре ключей, позицию в `ordinal`, а `label/icon/class` в одноимённых колонках. Повтор цели сохраняется как отдельное вхождение. |
| `feat.data.requirements/description/homebrew` | `feats.prerequisite_text/description/homebrew`; NULL в `homebrew` означает отсутствие, а `0` — `false`. Для базы версии 1 колонка добавляется миграцией до чтения каталога. |
| `equipment.data.price/weight/description/homebrew` | `equipment.price_text/weight_lb/description/homebrew`; NULL в необязательных полях означает отсутствие, пустая цена и нулевая масса остаются значениями. |
| `equipment.data.categories[]` | `equipment_categories.category`, позиции в `position`; строки считываются по порядку, включая повторы. |
| `weapon.data.type/damage/price/weight/homebrew/special/description` | `weapons.weapon_type/weapon_type_order`, `damage_dice/damage_type`, `price_text/weight_lb/homebrew/special/description`. Пустые значения отличаются от отсутствующих. `mastery2024` хранится в `weapon_masteries_2024.mastery_code` и допускается только в пакете редакции 2024. |
| `weapon.data.properties[]` | `weapon_properties.position/name/description/distance`; необязательный полный ID хранится в `entity_refs` с ролью `weapon.property` и той же позицией. |
| `armor.data.type/armorClass/price/weight/description/disadvantage/requirement/duration` | `armor.armor_type/armor_type_order/ac_text/price_text/weight_lb/description/stealth_disadvantage/strength_requirement/donning_time`. Текст КД и длительности восстанавливается без нормализации. |
| `scene.data.description/campaignName` | `scenes.description/campaign_name`. |
| `scene.data.noteId/trackId/encounterIds[]` | Полные ID из `entity_refs` с ролями `scene.note/scene.track/scene.encounter`. Массив встреч собирается по `ordinal`, в том числе как `[]`. |
| `note.data.markdown` | `notes.markdown`. Исходный текст сохраняется целиком. |
| `track.data.atmosphere/loop/normalAudioId/combatAudioId` | `tracks.atmosphere/loop` и полные ID из `entity_refs` с раздельными ролями `track.normal-audio/track.combat-audio`. |
| `asset.data.fileName/mediaType/byteLength` | `assets.file_name/media_type/byte_length`. Байты читаются из секции с `local_id` управляемого пакета или из закреплённого в `draft_assets.blob_path` файла. |

Для интерфейса книги заклинаний `PackSpellbookRepository` преобразует `entityId` в `url`, `name.ru/en` в `name.rus/eng`, `source.code` в `shortName`, `source.group.code` в `group.shortName`, а каждую связь класса — в `url/name/icon/class`. Когда код источника отсутствует, в интерфейсе вместо него показывается название источника. Редактор использует исходную ревизию и сохраняет неотображаемые `source.pages` и отсутствующие значения, если их экранное представление не изменилось. Полный ID нельзя изменить при правке. Отсутствующие и пустые списки связей восстанавливаются отдельно; новая связь задаётся полным ID. Фильтры уровней, школ, источников и классов, поиск по обоим именам и страницы списка применяются в SQLite. Разрешение ссылки зависит от доступности целевого типа и включённости пакета; классы и подклассы хранятся в каталоге этапа 4.

Ссылки из Markdown извлекаются парсером этапа 1. Запись в `entity_refs` для каждого использования включает исходное поле и позицию, например `data.markdown@12:8`. Это сохраняет отдельную диагностику для нескольких ссылок в одном поле, в том числе при использовании одного определения Markdown. Ссылки на класс, подкласс и встречу сохраняются с полным ID и метаданными. Классы и подклассы добавлены на этапе 4, встречи — на этапе 5.

## Карта SQL справочников этапа 4

Ниже `data.*` обозначает поля формата пакета; соответствие старым моделям указано там, где имена отличаются. Карта сверена с `monsterRows.ts`, `backgroundRows.ts`, `artifactRows.ts`, `classRows.ts`, `raceRows.ts`, `rows.ts` и `references.ts`. Общие ID, имена и source хранятся в `entities` и `sources`, как указано выше. Все дочерние таблицы используют `(pack_id, local_id)` владельца. Полный ID ссылки восстанавливается из `entity_refs.to_pack_id:to_local_id`; `ordinal` связывает её с позицией соответствующего элемента. Это описание хранения, а не утверждение, что каждый вариант редактирования в UI уже проверен.

| Поле | Таблицы и колонки |
| --- | --- |
| Монстр `type` | `monsters.creature_type`, `type_is_object`, `type_order`; исходная строка отличается от объекта. |
| `challengeRating`, `size.rus/eng/cell`, `experience`, `proficiencyBonus`, `alignment`, `armorClass` | `monsters.challenge_text`, `size_ru/size_en/size_cell`, `experience`, `proficiency_text`, `alignment`, `armor_class`. `challenge_rating` — производное число для фильтра, исходный текст восстанавливается из `challenge_text`. |
| `hits.average/formula/sign/bonus/text` | `monsters.hit_points/hit_formula/hit_sign/hit_bonus/hit_text`. Наличие объекта — флаг `hits` в `presence_flags`; NULL необязательной колонки отличается от пустой строки и нуля. |
| `ability` | `monster_abilities.ability/score`; наличие объекта — `presence_flags`. |
| `speed[]` | `monster_ordered_values` category `speed`: `position/name/value_number/auxiliary` для имени, значения и `additional`. |
| `savingThrows[]`, `skills[]`, `feats[]` | `monster_ordered_values` с одноимённой category, `position/name`; `value_text/value_number/value_kind` сохраняют тип значения, а `auxiliary` хранит `savingThrows.shortName`. |
| `damageVulnerabilities[]`, `damageResistances[]`, `damageImmunities[]`, `conditionImmunities[]`, `languages[]`, `environment[]` | `monster_ordered_values.category/position/name`; позиция сохраняет повторы и пустые строки. |
| `senses.passivePerception`, `senses.senses[]` | `monsters.passive_text`; элементы в `monster_ordered_values` с category `senses`, `position/name/value_number`. Флаги объекта и вложенного массива независимы. |
| `actions[]`, `bonusActions[]`, `reactions[]` | `monster_ordered_values` с одноимённой category и `position/name/value_text/value_number/value_kind`; полные `entityId` и `weaponId` в `entity_refs` с раздельными ролями `monster.<category>.entity` и `monster.<category>.weapon`, по `ordinal`. |
| `legendary`, `mythic` | `monsters.legendary_actions_count/legendary_description` и `mythic_actions_count/mythic_description`; списки — `monster_ordered_values` category `legendary` или `mythic`, `position/name/value_text/value_number/value_kind`. |
| `lair.description/action/effect`, `description` | `monsters.lair_description/lair_action/lair_effect`, `description`. |
| `armors[]`, `tags[]`, `images[]` | Броня — `monster_ordered_values` category `armors`, `position/name/auxiliary` (тип), ссылка — `entity_refs` роль `monster.armor`; теги — category `tags`, `position/name/value_text` (описание); картинки — `entity_refs` роль `monster.image`, `ordinal`. |
| Необязательные объекты и списки монстра | Биты `monsters.presence_flags` заданы в `monsterRows.ts`: отдельные биты для `size`, `hits`, `speed`, `ability`, `savingThrows`, `skills`, четырёх категорий иммунитета/сопротивления, `senses`, `senseValues`, `languages`, `feats`, трёх действий, `legendary`, `mythic`, `lair`, `tags`, `environment`, `armors`. Бит и отсутствие строк различают отсутствие и `[]`. `images` обязателен. |
| Предыстория `startGold/toolOwnership/language/skillName/skillDescription/personalization/description/homebrew/associatedMarkdown` | `backgrounds.starting_gold/tool_proficiency_text/language_text/feature_name/feature_description/personalization/description/homebrew/associated_markdown`. `associatedMarkdown` соответствует содержимому `associatedHtml` после преобразования в формат пакета; старый URL не является отдельным полем схемы пакета. |
| `skills[]`, `equipments[]` | `background_grants.category` (`skill` или `equipment`), `position/name`. |
| `personalizationTables[]` | `backgrounds.has_personalization_tables`; `background_tables.table_position/table_type/table_name/roll_formula`; `background_table_rows.row_number` сохраняет даже пустые строки, `-1` — заголовок; `background_table_cells.row_number/column_number/value` хранит ячейки. |
| Магический предмет `type`, `rarity`, `customization`, `homebrew`, `description` | `magic_items.item_type/item_type_order`, `rarity_type/rarity_name/rarity_short`, `requires_attunement/homebrew/description`. |
| `price.dmg/xge`, `cost.dmg/xge` | `magic_items.price_dmg/price_xge`, `cost_dmg/cost_xge`; `has_cost` отличает отсутствие объекта стоимости от объекта с NULL-полями. |
| `detailType[]`, `images[]`, `detailCustomization[]` | `magic_items.has_detail_type/has_images/has_options`; `magic_item_detail_types.position/name/type` и ссылка с ролью `magic-item.base`; изображения — `entity_refs` роль `magic-item.image`; варианты — `magic_item_options.position/description`. `detailType.entityId = null` означает отсутствие соответствующей ссылки. |
| Класс и подкласс `dice`, `content`, `progression` | `classes` или `subclasses`: `dice_text`, `description`, `has_progression`. Текст кости не преобразуется в число. |
| Подкласс `parentId`, `archetypeType.name/order` | `entity_refs` роль `subclass.class`; `subclasses.archetype_type/archetype_order`. Вид сущности `entities.kind` различает класс и подкласс. |
| `progression.columns[]` | `class_progression_columns.position/key/label/prefix/suffix`. |
| `progression.levels[]` | `class_progression_levels.position/level/proficiency/has_features/has_values`; особенности — `class_progression_features.level_position/position/value`; значения — `class_progression_values.level_position/position/key/text_value/number_value`. Признаки различают отсутствие и пустые массив/объект; текст и число хранятся раздельно. |
| Раса и подраса `type`, `group`, `size`, `description` | `races` или `subraces`: `creature_type/type_order/group_name/group_order/size/description`. |
| `abilities[]`, `speed[]`, `skills[]`, `additionalSections[]` | `race_ordered_values.category/position/text1/text2/text3/number_value`: `ability` = `key/name/shortName/value`, `speed` = `name/additional/NULL/value`, `skill` = `name/description`, `section` = `title/markdown`. `races.has_sections` или `subraces.has_sections` отличает отсутствие от пустого списка. |
| `imageId`, подраса `parentId` | `entity_refs` роли `race.image` и `subrace.race`; обратный список подрас строится по родительским ссылкам. |
| Раздел экрана мастера, правило, состояние: `order/description/group/icon` | Соответственно `rule_groups`, `rules` или `conditions`: `sort_order/description/group_text/icon`. У состояния `code` — `conditions.code`. |
| Раздел `parentId`, правило или состояние `groupId` | `entity_refs` роли `rule.parent` и `rule.group`; при чтении правила и состояния поддерживается также прежняя роль `rule.parent`. Текст `group_text` хранится независимо от ссылки. |

Необязательные скалярные поля с NULL восстанавливаются как отсутствующие, если схема не задаёт явный `null`; пустые строки, `0` и `false` остаются значениями. Для перечисленных флагов присутствия пустые коллекции не смешиваются с отсутствующими. Порядок считывается по `position` или `ordinal`. Поля Markdown хранят исходный текст; ссылки, извлечённые из него, дополнительно индексируются в `entity_refs` и не заменяют текст. Общие поля редакций 2014/2024 используют эти же таблицы; специальные расширения применяются только к соответствующим полям, например `weapon_masteries_2024`.
