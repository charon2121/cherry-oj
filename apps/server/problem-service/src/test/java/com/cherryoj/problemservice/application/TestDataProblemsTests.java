package com.cherryoj.problemservice.application;

import static org.assertj.core.api.Assertions.assertThat;

import com.cherryoj.problemservice.storage.TestDataStore.AssetException;
import com.cherryoj.problemservice.storage.TestDataStore.Reason;
import java.io.IOException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class TestDataProblemsTests {
    @Test
    void uploadsAndEditsShareADiagnosticCodeButExplainDifferentFailures() {
        var zip = new AssetException(Reason.TOO_MANY_FILES, null, "20");
        var edit = new AssetException(Reason.EDIT_TOO_MANY_FILES);
        assertThat(zip).hasMessage("TEST_DATA_TOO_MANY_FILES");
        assertThat(edit).hasMessage(zip.getMessage());

        var uploadError = TestDataProblems.from(zip);
        assertThat(uploadError.status()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(uploadError.code()).isEqualTo("INVALID_TEST_DATA_ARCHIVE");
        assertThat(uploadError).hasMessage("ZIP 里的文件超过 20 个的上限。");

        var editError = TestDataProblems.from(edit);
        assertThat(editError.status()).isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
        assertThat(editError.code()).isEqualTo("VALIDATION_FAILED");
        assertThat(editError).hasMessage("测试数据的文件数量超过上限。");
    }

    @Test
    void storageFailureDoesNotExposeInternalDetails() {
        var failure = new AssetException(Reason.STORAGE_WRITE_FAILED, new IOException("private/path"));
        var error = TestDataProblems.from(failure);
        assertThat(error.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(error.code()).isEqualTo("TEST_DATA_STORAGE_UNAVAILABLE");
        assertThat(error).hasMessage("测试数据暂时不可用。");
    }
}
