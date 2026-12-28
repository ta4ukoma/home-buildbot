# Home Buildbot

[![Проверка двух сборок и портала](https://github.com/ta4ukoma/home-buildbot/actions/workflows/portal.yml/badge.svg?branch=main)](https://github.com/ta4ukoma/home-buildbot/actions/workflows/portal.yml)

**[Открыть демо портала](https://ta4ukoma.github.io/home-buildbot/)** · [Манифест](https://ta4ukoma.github.io/home-buildbot/manifest.json)

Демо обновляется после успешной проверки обеих платформ в GitHub Actions. Номер сборки ведёт в журнал запуска. В карточках доступны контрольные суммы и отчёты CycloneDX. Для запуска сборок и скачивания прошивок разверните стенд локально.

Домашний стенд для сборки OpenWrt с LuCI. На одной странице можно запустить сборку, следить за шагами Buildbot, открыть журнал и скачать образы с контрольными суммами. Обе платформы собираются независимо в категории **DEVELOP**.

| Платформа | Воркер | Target / профиль OpenWrt 25.12.7 |
| --- | --- | --- |
| Виртуальный роутер x86-64 | `worker-x86` | [x86/64](https://downloads.openwrt.org/releases/25.12.7/targets/x86/64/) · `generic` |
| SNR AX2, SNR-RT622-G41, Wi-Fi 6 AX3000 | `worker-snr` | [mediatek/filogic](https://downloads.openwrt.org/releases/25.12.7/targets/mediatek/filogic/) · `snr_snr-cpe-ax2` |

## Первый запуск

Нужны Docker Desktop с Compose v2 и интернет. В каталоге проекта выполните

```sh
docker compose up -d --build
```

1. Откройте [портал](http://localhost:8080/artifacts/). При первом запуске дождитесь подключения двух воркеров к [Buildbot](http://localhost:8010/).
2. На карточке платформы нажмите **Build → Запустить**. Повторите на второй карточке, чтобы собрать оба комплекта параллельно.
3. Нажмите на строку текущего шага, чтобы открыть журнал. После успешной сборки нажмите **Обновить артефакты**. Кнопка **ReBuild** повторяет завершённую сборку.
4. Для виртуальной машины выберите `combined.img.gz` для BIOS или `combined-efi.img.gz` для UEFI. Распакуйте образ перед подключением виртуального диска.

**SNR AX2.** Профиль предназначен для MediaTek MT7981. Перед прошивкой проверьте ревизию платы, загрузчик и разметку флеш-памяти. Образ sysupgrade предназначен для обновления совместимой установки OpenWrt. Портал показывает initramfs recovery, только если он есть в результатах сборки. Испытания на физическом роутере не проводились.

## Где что менять

Начните с [master/master.cfg](master/master.cfg). Настройки мастера, два воркера и таблица платформ находятся в начале файла. Ниже идут публикация, фабрика шагов, билдеры и один ручной планировщик DEVELOP.

| Шаг | Что происходит |
| --- | --- |
| 1 | [step1.py](worker/steps/step1.py) скачивает ImageBuilder и проверяет SHA-256 по таблице в master.cfg. Проверенный архив используется повторно в том же контейнере. |
| 2–3 | Воркер показывает репозитории пакетов и доступные профили в журнале. |
| 4 | `make image` собирает файловую систему и образы из готовых пакетов OpenWrt. Список дополнительных пакетов задаёт аргумент `PACKAGES=luci`. |
| 5 | [step5.py](worker/steps/step5.py) отбирает образы, складывает вспомогательные файлы в raw и загруженные APK в packages. При наличии CycloneDX рядом с образом появляется ссылка на список компонентов. |
| Публикация | DirectoryUpload передаёт каталог мастеру. [publish.py](master/scripts/publish.py) проверяет суммы, записывает метаданные, обновляет latest и оставляет пять последних сборок каждой платформы. |
| Портал | [generate_artifacts_manifest.py](master/scripts/generate_artifacts_manifest.py) под блокировкой обновляет [manifest.json](http://localhost:8080/artifacts/manifest.json) через атомарную замену. [tree.js](master/artifacts-ui/tree.js) читает дерево файлов и получает статусы из API Buildbot. |

Файлы доступны также через [обычный листинг nginx](http://localhost:8080/artifacts-raw/). Пример пути к контрольным суммам — `DEVELOP/x86/x86-64/latest/raw/sha256sums`. Пути в этом файле отсчитываются от raw.

## Как воспроизвести проверку GitHub Actions

После запуска Docker Compose выполните `python3 tests/run_builds.py` вместо ручного запуска из карточек. Скрипт дождётся двух воркеров, запустит обе сборки через API портала, проверит их завершение, скачает образы и сравнит SHA-256.

При каждом push в main [GitHub Actions](https://github.com/ta4ukoma/home-buildbot/actions/workflows/portal.yml) повторяет этот сценарий на чистой Ubuntu. В успешном запуске доступен артефакт **verified-manifest**. Значок показывает результат проверки сборки и публикации файлов. Загрузка образов на реальном оборудовании в проверку не входит.

## Проверка и остановка

```sh
docker compose ps
docker compose logs -f master worker-x86 worker-snr
# Изолированный тест генератора на macOS или Linux с Python 3.10+
python3 -m unittest discover -s tests
# После сборки обеих платформ скачивает образы и сверяет SHA-256
python3 tests/check_portal.py
# Останавливает стенд, сохраняя базу и артефакты в томах Docker
docker compose down
```

После изменения master.cfg или Python-скриптов повторите команду первого запуска. Файлы интерфейса подключены напрямую, для них достаточно обновить страницу. На Apple Silicon воркеры запускаются с эмуляцией linux/amd64, так как архивы ImageBuilder содержат утилиты x86-64.

## Локальный доступ

Порты 8080 и 8010 привязаны к 127.0.0.1. У портала и Buildbot нет авторизации. Демонстрационные пароли воркеров `demo-x86` и `demo-snr` указаны в [docker-compose.yml](docker-compose.yml). Их можно заменить переменными `X86_PASSWORD` и `SNR_PASSWORD`. Для доступа из сети потребуется отдельно настроить аутентификацию и права запуска.
