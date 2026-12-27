package com.cherryoj.server.files;

import java.io.IOException;
import java.util.UUID;

/** 不可变对象。调用方负责授权、元数据与生命周期，存储实现只接收服务端分配的编号。 */
interface FileStore {
    void put(UUID id, byte[] content) throws IOException;

    byte[] get(UUID id, int sizeBytes) throws IOException;

    void delete(UUID id) throws IOException;
}
