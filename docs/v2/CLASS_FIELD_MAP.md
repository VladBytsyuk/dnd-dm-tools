# Проекция классов и подклассов

`classes.dice_text/description/has_progression` и `subclasses.dice_text/description/has_progression` сохраняют исходную кость хитов, Markdown и наличие прогрессии. `subclasses.archetype_type/archetype_order` хранят тип архетипа. Родитель восстанавливается по полному ID из `entity_refs` с ролью `subclass.class`; запись связи, проверка типа и редакции относятся к общему слою.

`class_progression_columns` и `class_progression_levels` хранят позиции, строки и числа. `class_progression_features` сохраняет порядок и повторы; `class_progression_values` хранит ключ, позицию и отдельно текстовое или числовое значение. Флаги `has_features/has_values` различают отсутствие и пустые коллекции. Таблицы прогрессии ссылаются на `entities` и удаляются каскадно.

`associatedUrl` и числовой ID старой модели являются служебными; содержимое `associatedHtml` должно быть преобразовано в Markdown с сохранением значимых разделов и таблиц до упаковки. Миграция и проекция пока не подключены к основному каталогу и reference DDL; интерфейс требует рендера Markdown и проекции прогрессии.
