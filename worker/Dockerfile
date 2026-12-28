FROM python:3.12-slim
RUN pip install --no-cache-dir buildbot-worker==4.0.4
RUN apt-get update && apt-get install -y --no-install-recommends clang gettext-base libgmp-dev libmpc-dev libmpfr-dev python3-dev python3-pyelftools python3-venv python3-pip python3-wheel python3-yaml perl patch quilt ccache curl zip jq bc cpio g++ build-essential git file gawk gettext libncurses-dev libssl-dev python3-setuptools rsync unzip wget zlib1g-dev flex bison bzip2 xz-utils ca-certificates zstd time swig libelf-dev && rm -rf /var/lib/apt/lists/*
RUN useradd -m builder
RUN pip install --no-cache-dir Twisted==23.10.0
COPY steps/ /steps/
USER builder
WORKDIR /home/builder
CMD ["sh","-ec","buildbot-worker create-worker --force worker master:9989 \"$WORKER_NAME\" \"$WORKER_PASSWORD\"; unset WORKER_PASSWORD; exec buildbot-worker start --nodaemon worker"]
