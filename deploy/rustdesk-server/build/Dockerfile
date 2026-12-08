# Builds hbbs and hbbr from the public source tree in ./src, without any build-time patch.
FROM rust:1.88-alpine AS builder
RUN apk add --no-cache musl-dev build-base
# The same source must give the same binary.
ARG SOURCE_DATE_EPOCH
ENV SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH}
WORKDIR /src
COPY src/ .
RUN cargo build --release --all-features --target x86_64-unknown-linux-musl -j 2

FROM scratch
COPY --from=builder /src/target/x86_64-unknown-linux-musl/release/hbbs /usr/bin/hbbs
COPY --from=builder /src/target/x86_64-unknown-linux-musl/release/hbbr /usr/bin/hbbr
# The licence and the source of this build belong into the image (AGPL-3.0).
COPY licenses/AGPL-3.0.txt /licenses/AGPL-3.0.txt
COPY licenses/SOURCE.txt /licenses/SOURCE.txt
WORKDIR /root
ENV HOME=/root
