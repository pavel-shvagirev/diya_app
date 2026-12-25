# Выпуск релизов

Сборки не содержат идентификатора или секрета приложения Яндекса, workflow релиза их не требует:
каждый пользователь регистрирует своё приложение, см. [SIGN_IN.md](SIGN_IN.md).

## Локальная сборка

Для своей сборки не нужны доступ к GitHub Actions, ключи подписи или аккаунт Яндекса.
Нужны Git, интернет, Node.js 22.24.0 (см. `.nvmrc`) и npm 10.9.9, как в CI. Используйте Node.js
для архитектуры компьютера. Для сборки нативных модулей из исходников нужны Python 3 и инструменты
C++: Xcode Command Line Tools на macOS, Visual Studio Build Tools с C++ на Windows, `make` и `g++`
на Linux. Для RPM нужен `rpm`. Команды выполняйте по одной; при ошибке остановитесь.

Для новой копии выполните первые две команды. В существующей начните с проверки версий в корне
проекта. На Mac с Apple Silicon ожидается `darwin-arm64`.

```sh
git clone https://github.com/pavel-shvagirev/diya_app.git
cd diya_app
node --version
npm --version
node -p "process.platform + '-' + process.arch"
```

### Подготовить и проверить проект

`npm ci` заменяет `node_modules`. Не пропускайте проверку подписей и происхождения пакетов.
Для E2E нужен графический сеанс. Тест сам создаёт временный профиль и использует Диск в памяти.

```sh
node scripts/check-dependencies.mjs
node --test scripts/check-dependencies.test.mjs
npm ci --ignore-scripts --no-audit --no-fund
node scripts/audit-signatures.mjs
node scripts/build-inputs.mjs
node --test scripts/electron-inputs.test.mjs
npm run prepare
npm run native:rebuild:node
npm run check
npm run e2e
```

### Запустить без установки

Необязательно. Выберите команду для macOS/Linux или PowerShell. Пользуйтесь только тестовым
аккаунтом и отдельной локальной папкой для синхронизации: временный профиль не изолирует облако.
После проверки полностью завершите приложение через меню, а не просто закройте окно.

```sh
profile=$(mktemp -d) && YADISK_USER_DATA="$profile" npm start
```

```powershell
$env:YADISK_USER_DATA = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid()))).FullName
npm start
Remove-Item Env:YADISK_USER_DATA
```

### Собрать установщик

На Mac с Apple Silicon из корня проекта:

```sh
npm run build
npm run native:rebuild:electron
npm run dist:mac -- --arm64
node scripts/notices.mjs release/mac-arm64/Diya.app/Contents/Resources
```

`build` компилирует приложение в `dist/`, а `dist:mac` упаковывает его в `release/`.
Ищите `diya-<версия>-mac-arm64.dmg` и ZIP рядом с ним. Для другой системы замените команду
упаковки по таблице. Для проверки лицензий передайте `scripts/notices.mjs` папку `resources`
с `app.asar` внутри `release/*-unpacked/` на Windows или Linux. Не смешивайте старые и новые
результаты. Если нужны только файлы приложения без установщика, вместо упаковки выполните
`npm run package`. Локальная упаковка ничего не публикует и не создаёт SBOM автоматически.

| OS      | Node.js | target          | npm                             | Файлы              |
| ------- | ------- | --------------- | ------------------------------- | ------------------ |
| macOS   | arm64   | `macos-arm64`   | `npm run dist:mac -- --arm64`   | DMG, ZIP           |
| Linux   | x64     | `linux-x64`     | `npm run dist:linux -- --x64`   | AppImage, DEB, RPM |
| Linux   | arm64   | `linux-arm64`   | `npm run dist:linux -- --arm64` | AppImage, DEB, RPM |
| Windows | x64     | `windows-x64`   | `npm run dist:win -- --x64`     | EXE, portable EXE  |
| Windows | arm64   | `windows-arm64` | `npm run dist:win -- --arm64`   | EXE, portable EXE  |

Ошибка `NODE_MODULE_VERSION` означает несовпадение сборки SQLite и среды запуска. Перед
`npm run check` после Electron выполните `npm run native:rebuild:node`, перед запуском Electron
после Node.js — `npm run native:rebuild:electron`. Не отключайте проверку подписей ради сборки.

## Сборка в GitHub Actions

Для пробной сборки выберите **Actions → Release → Run workflow**, доверенную ветку и одну цель
из таблицы. По умолчанию `all` запускает все пять сборок. Это не публикация. Нужны права запуска
Actions. Для команд ниже нужны GitHub CLI и Bash. Выполняйте их **вместо** запуска через сайт.
Пример для Mac:

```sh
gh auth status
gh workflow run release.yml --ref main -f target=macos-arm64
gh run list --workflow release.yml --branch main --event workflow_dispatch \
  --limit 5 --json databaseId,createdAt,headBranch,headSha,status,conclusion,url
```

Сверьте время запуска, ветку и `headSha` с нужным коммитом. Замените `123456789` на `databaseId`
своего запуска. После успешного завершения скачайте файлы из **Artifacts** на странице запуска
или распакуйте их через CLI в новый каталог:

```sh
RUN_ID=123456789
gh run watch "$RUN_ID" --exit-status
gh run download "$RUN_ID" -D "$HOME/Downloads/diya-$RUN_ID"
```

При ошибке посмотрите `gh run view "$RUN_ID" --log-failed`. Для сбоя инфраструктуры повторите
только нужное задание: узнайте `databaseId` через `gh run view "$RUN_ID" --json jobs`, затем
выполните `gh run rerun "$RUN_ID" --job JOB_ID`, заменив `JOB_ID` на номер задания.

### Сохранить архивы для согласования

Для выпуска нужен запуск `gh workflow run release.yml --ref main -f target=all` после шага 2
ниже. Возьмите ID именно этого запуска. `gh run download` распаковывает архивы. Для шага 4
нужны **исходные ZIP**, не перепакованные файлы. Сохраните их вне репозитория (Bash, `unzip`):

```bash
(
  set -euo pipefail
  ZIP_DIR="$HOME/Downloads/diya-review-$RUN_ID"
  mkdir "$ZIP_DIR"
  gh api "repos/{owner}/{repo}/actions/runs/$RUN_ID/artifacts?per_page=100" \
    --jq '.artifacts[] | [.id, .name] | @tsv' |
  while IFS=$'\t' read -r id name; do
    [[ "$id" =~ ^[0-9]+$ && "$name" =~ ^installers-[a-zA-Z0-9.-]+$ ]]
    gh api "repos/{owner}/{repo}/actions/artifacts/$id/zip" > "$ZIP_DIR/$name.zip"
    unzip -tq "$ZIP_DIR/$name.zip"
  done
  files=("$ZIP_DIR"/installers-*.zip)
  test "${#files[@]}" = 5
)
```

Если каталог уже есть, не перезаписывайте его. После проверки содержимого укажите
`"$HOME/Downloads/diya-review-$RUN_ID"` вместо `ZIP_DIR` на шаге 4. Проверка ZIP не заменяет
сверку хешей и проверку содержимого.

## Выпуск релиза

1. Обновите `version` в `package.json` (и `package-lock.json`:
   `npm version X.Y.Z --no-git-tag-version`). Замените `[Не выпущено]` в `CHANGELOG.md` и
   `[Unreleased]` в `CHANGELOG.en.md` на `[X.Y.Z] - ГГГГ-ММ-ДД`. В каждом файле над новым
   релизом оставьте пустой раздел с исходным заголовком.
2. На точном коммите `main` выполните `npm run check` и `npm run e2e` с изолированным тестовым
   профилем. Дождитесь CI (все три системы и E2E) и CodeQL. Для каждого предупреждения в GitHub
   Security зафиксируйте исправление или обоснование отклонения. Открытые блокируют согласование.
3. **Actions → Release → Run workflow** на `main`, `target: all`. Другие ветки и отдельные платформы
   годятся только для тестов. Повторяйте лишь неудачные задания. Проверьте все пять архивов
   (12 установщиков): состав приложения, лицензии, отсутствие личных данных. Не публикуйте журналы
   и личные данные.
4. Сохраните исходные `installers-*.zip` вне репозитория. В чистом рабочем дереве на macOS или Linux
   выполните `node scripts/release-gate.mjs RUN_ID ZIP_DIR`, указав ID запуска Release и папку
   архивов. Скрипт проверит все пять хешей. GitHub CLI нужен доступ ко всем трём видам предупреждений.
   Только после проверки запишите значение после `=` в переменную репозитория
   Actions `DIYA_RELEASE_REVIEW`. Это согласование сопровождающего, не секрет. Скрипт только читает
   GitHub. Не добавляйте личный токен в Actions.
5. Workflow тега должен проверить согласование в течение 24 часов с момента его создания локальным
   скриптом. Подпишите тег на проверенном коммите: `git tag -s vX.Y.Z -m vX.Y.Z`, затем
   `git push origin vX.Y.Z`. GitHub должен подтвердить подписи тега и коммита.
   Используйте ключ подписи, зарегистрированный на GitHub.
   Тег должен совпадать с `package.json`. Workflow перепроверит вершину `main`, CI,
   CodeQL, npm audit, запуск Release, идентификаторы и хеши архивов. В черновик попадут проверенные
   файлы **без пересборки**. Отсутствие, изменение или истечение срока действия данных блокирует
   черновик. После изменения нужна новая проверка.
6. Проверьте успешную сверку ID нового черновика и хешей на GitHub. В нём должны быть только
   12 установщиков, пять SBOM и `SHA256SUMS.txt`. Проверьте подтверждение
   сборки и исходный коммит, замените автоматическое описание разделом из списка изменений,
   установите пакет и проверьте вход, просмотр и синхронизацию. Публикация только вручную.
   Ручной запуск workflow ничего не публикует.

Замечания npm High и Critical всегда блокируют выпуск. Только для Low и Moderate через проверенный
PR можно добавить в `scripts/release-exceptions.json` числовой `source`, поля `name`, `range`,
`severity` из `npm audit --json`, `evidence` (влияние, меры защиты и ссылка на разбор) и `expires`
(ГГГГ-ММ-ДД, полночь UTC, до 14 дней). Удаляйте устаревшие исключения. Сопровождающий согласует их
вместе с конкретным коммитом. Для ошибок подписей, целостности и тестов исключений нет.

При сборке `node scripts/notices.mjs` собирает тексты лицензий в `dist/notices`.
В workflow Release до загрузки артефактов проверяются лицензии в распакованном приложении.
После установки проверьте `resources/notices` (на macOS — `Contents/Resources/notices`).
При изменении зависимостей сверяйте список в `scripts/notices.mjs` с составом приложения.

Release использует новый кеш инструментов. Перед упаковкой `node scripts/build-inputs.mjs --seed`
проверяет архивы из `scripts/build-inputs.json`. Перед изменением списка сверяйте выпуски
поставщиков и суммы SHA-256. На машинах Ubuntu нужен `rpm` версии `6.0.1-1build1`.
Workflow не устанавливает и не обновляет системные пакеты.

## Подпись

- macOS: ad-hoc подпись (`mac.identity: "-"`, без сертификата); без нотаризации.
- Windows: без подписи.
- Release и Repro отключают автопоиск сертификатов через `CSC_IDENTITY_AUTO_DISCOVERY: 'false'`.

Сертификаты издателя не используются. До публикации проверьте каждый файл по инструкции
[в README](../README.md#проверка-скачанного-файла). Сверьте также SHA исходного коммита
через `--source-digest` в `gh attestation verify`. При ошибке оставьте релиз черновиком.

## SBOM

Сверьте каждый `*.cdx.json` (CycloneDX 1.6) с распакованными установщиками той же платформы.
На целевой ОС используйте копию репозитория на коммите релиза с установленными зависимостями.
Из корня репозитория выполните `node scripts/sbom.mjs RESOURCES OUTPUT`. `RESOURCES` — папка
с `app.asar`, `OUTPUT` — путь к новому файлу. Сравните его с приложенным SBOM.
Проверьте `gh attestation verify` для каждого SBOM так же, как для
установщика. Состав включает модули ASAR, хеши JavaScript, SQLite и шрифтов. Electron и библиотеки
интерфейса указаны как входные зависимости, а не как полный перечень компонентов Chromium.
При расхождении не публикуйте черновик. Если слияние заблокировано, владелец сверяет сохранённые
правила ветки и тегов, исправляет только отказавшую проверку и повторяет её без обхода защиты.

## Сравнение сборок

Запустите **Repro** вручную на доверенной ветке. Выберите одну цель (по умолчанию `linux-x64`)
или `all`. Для каждой цели один раннер дважды собирает один коммит в разных каталогах с отдельными
кешами. Нужен доступ к сети. Проверка не публикует файлы и не заменяет проверки Release.

Для каждой локальной сборки оставьте в `release/` одно распакованное приложение и его установщики.
Создайте там один `*.cdx.json` по инструкции выше: `npm run dist` его не создаёт.
Для двух сборок одной платформы выполните
`node scripts/repro.mjs first/release second/release`. Сравниваются относительные пути и SHA-256
ресурсов, включая ASAR, распакованные нативные модули, а также SBOM. Время изменения файлов
не учитывается, подписанные байты не исключаются. Потеря или изменение содержимого прерывает
проверку. Имена установщиков должны совпасть. Различия байтов установщиков выводятся отдельно:
перед распространением разберите их причины. Успех проверки сам по себе не доказывает побайтовую
воспроизводимость установщиков, всей среды Electron или сборок на другой машине.
