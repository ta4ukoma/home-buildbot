#!/bin/sh
set -eu
python /steps/step1.py 25.12.7 9b2171e9c4934faed2e074f9075c26686b55b505
(cd source && ./scripts/feeds update -a && ./scripts/feeds install luci)
python /steps/step3.py x86/64 generic
python /steps/step3.py mediatek/filogic snr_snr-cpe-ax2
