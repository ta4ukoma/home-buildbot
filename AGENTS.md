# Home Buildbot — full-build

Ветка собирает OpenWrt из исходников. Платформы, шаги и параллелизм
`JOBS` заданы в `master/master.cfg`. При обновлении OpenWrt сверяйте тег
и хеш коммита, ревизии в `worker/steps/feeds.conf` и профили обеих платформ.
При изменении платформ обновляйте также `tests/prepare.sh`,
`tests/check_portal.py` и таблицу в README.

## Публикация

- Сохраняйте проверку SHA-256, блокировку при параллельной публикации,
  атомарную замену манифеста и ротацию пяти сборок на платформу.
- При изменении формата манифеста проверьте `master/artifacts-ui/tree.js`
  и тесты портала.

## Проверки из корня проекта

- Манифест без Docker — `python3 -m unittest discover -s tests`.
- Подготовка исходников и обеих конфигураций, как в GitHub Actions —
  `docker compose build master worker-x86`, затем
  `docker compose run --rm --no-deps -T worker-x86 sh -s < tests/prepare.sh`.
- Полная компиляция — `docker compose up -d --build`, затем
  `python3 tests/run_builds.py`. Скрипт запускает обе сборки параллельно
  и проверяет портал. Для готовых сборок достаточно `python3 tests/check_portal.py`.

В отчёте различайте подготовку исходников, компиляцию и проверку на устройстве.
