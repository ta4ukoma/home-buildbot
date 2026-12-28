FROM python:3.12-slim
RUN pip install --no-cache-dir 'buildbot[bundle]==4.0.4'
RUN pip install --no-cache-dir Twisted==23.10.0
WORKDIR /buildbot
COPY master.cfg scripts/ /config/
CMD ["sh","-ec","if [ ! -f buildbot.tac ]; then buildbot create-master .; fi; cp /config/master.cfg .; buildbot upgrade-master .; python /config/generate_artifacts_manifest.py /artifacts; exec buildbot start --nodaemon ."]
