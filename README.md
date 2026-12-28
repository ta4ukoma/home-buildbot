# Home Buildbot

[![Проверка подготовки исходников](https://github.com/ta4ukoma/home-buildbot/actions/workflows/portal.yml/badge.svg?branch=full-build)](https://github.com/ta4ukoma/home-buildbot/actions/workflows/portal.yml)

Ветка **full-build** собирает OpenWrt с LuCI из исходников. Быстрый вариант с ImageBuilder находится в [main](https://github.com/ta4ukoma/home-buildbot/tree/main). На одной странице можно запустить сборку, следить за шагами Buildbot, открыть журнал и скачать образы с контрольными суммами. Обе платформы собираются независимо в категории **DEVELOP**.

| Платформа | Воркер | Target / профиль OpenWrt 25.12.7 |
| --- | --- | --- |
| Виртуальный роутер x86-64 | `worker-x86` | [x86/64](https://downloads.openwrt.org/releases/25.12.7/targets/x86/64/) · `generic` |
| SNR AX2, SNR-RT622-G41, Wi-Fi 6 AX3000 | `worker-snr` | [mediatek/filogic](https://downloads.openwrt.org/releases/25.12.7/targets/mediatek/filogic/) · `snr_snr-cpe-ax2` |

## Первый запуск

Нужны Docker Desktop с Compose v2, интернет и запас места для двух деревьев сборки. Если запущен main, сначала выполните там `docker compose down`, затем `git switch full-build`. Ветки используют одинаковые порты и разные тома. В каталоге проекта выполните

```sh
docker compose up -d --build
```

1. Откройте [портал](http://localhost:8080/artifacts/). При первом запуске дождитесь подключения двух воркеров к [Buildbot](http://localhost:8010/).
2. На карточке платформы нажмите **Build → Запустить**. Для первой сборки на ноутбуке запускайте платформы по очереди. Каждая компилирует собственный toolchain. Параллелизм задаёт JOBS в master.cfg.
3. Нажмите на строку текущего шага, чтобы открыть журнал. После успешной сборки нажмите **Обновить артефакты**. Кнопка **ReBuild** повторяет завершённую сборку.
4. Для виртуальной машины выберите `combined.img.gz` для BIOS или `combined-efi.img.gz` для UEFI. Распакуйте образ перед подключением виртуального диска.

**SNR AX2.** Профиль предназначен для MediaTek MT7981. Перед прошивкой проверьте ревизию платы, загрузчик и разметку флеш-памяти. Образ sysupgrade предназначен для обновления совместимой установки OpenWrt. Портал показывает initramfs recovery, только если он есть в результатах сборки. Испытания на физическом роутере не проводились.

## Где что менять

Начните с [master/master.cfg](master/master.cfg). Настройки мастера, два воркера и таблица платформ находятся в начале файла. Ниже идут публикация, фабрика шагов, билдеры и один ручной планировщик DEVELOP.

| Шаг | Что происходит |
| --- | --- |
| 1 | [step1.py](worker/steps/step1.py) клонирует тег v25.12.7 и проверяет хеш коммита. |
| 2 | Обновление feeds packages, luci и routing, установка LuCI и зависимостей. Ревизии заданы в [feeds.conf](worker/steps/feeds.conf). |
| 3 | [step3.py](worker/steps/step3.py) задаёт профиль, LuCI и ccache, запускает make defconfig и проверяет параметры. |
| 4 | make download, tools/install, toolchain/install и world собирают инструменты, ядро, пакеты и образы. |
| 5 | [step5.py](worker/steps/step5.py) отбирает образы, связывает их с CycloneDX и сохраняет вспомогательные файлы в raw. |
| 6 | [step6.py](worker/steps/step6.py) собирает APK из bin/packages и bin/targets в каталог packages. |
| Публикация | DirectoryUpload передаёт каталог мастеру. [publish.py](master/scripts/publish.py) проверяет суммы, записывает метаданные, обновляет latest и оставляет пять последних сборок каждой платформы. |
| Портал | [generate_artifacts_manifest.py](master/scripts/generate_artifacts_manifest.py) под блокировкой обновляет [manifest.json](http://localhost:8080/artifacts/manifest.json) через атомарную замену. [tree.js](master/artifacts-ui/tree.js) читает дерево файлов и получает статусы из API Buildbot. |

Файлы доступны также через [обычный листинг nginx](http://localhost:8080/artifacts-raw/). Пример пути к контрольным суммам — `DEVELOP/x86/x86-64/latest/raw/sha256sums`. Пути в этом файле отсчитываются от raw.

## Как воспроизвести проверку GitHub Actions

GitHub Actions в этой ветке проверяет подготовку исходников и обе конфигурации. Значок не подтверждает компиляцию прошивок. Для повторения проверки выполните

```sh
docker compose build master worker-x86
docker compose run --rm --no-deps -T worker-x86 sh -s < tests/prepare.sh
```

Чтобы запустить обе полные сборки параллельно и проверить публикацию файлов, после запуска стенда выполните `python3 tests/run_builds.py`.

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

После изменения master.cfg или Python-скриптов повторите команду первого запуска. Файлы интерфейса подключены напрямую, для них достаточно обновить страницу. Дерево OpenWrt, загруженные исходники и ccache сохраняются между сборками внутри контейнера. Пересоздание контейнера или docker compose down очищает этот кеш.

## Локальный доступ

Порты 8080 и 8010 привязаны к 127.0.0.1. У портала и Buildbot нет авторизации. Демонстрационные пароли воркеров `demo-x86` и `demo-snr` указаны в [docker-compose.yml](docker-compose.yml). Их можно заменить переменными `X86_PASSWORD` и `SNR_PASSWORD`. Для доступа из сети потребуется отдельно настроить аутентификацию и права запуска.
