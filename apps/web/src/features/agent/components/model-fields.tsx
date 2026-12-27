import {
  Button,
  Description,
  FieldError,
  Input,
  InputGroup,
  Label,
  TextField,
} from '@heroui/react';
import { Eye, EyeOff } from 'lucide-react';
import { type Ref, useState } from 'react';

export const openAiUrl = 'https://api.openai.com/v1';

// 仅用于判断能否沿用密钥。提交用户填的原地址，公网及路径检查由服务端完成。
export function modelEndpoint(value: string) {
  const [, origin, path = ''] = /^(https:\/\/[^\\/?#@\s]+)(\/[a-z0-9._~/-]*)?$/i.exec(value) ?? [];
  if (
    !origin ||
    !URL.canParse(value) ||
    value.length > 1024 ||
    /:$|:0+$/.test(origin) ||
    /\/\.{1,2}(\/|$)|\/\/|\/responses\/responses\/?$/.test(path)
  )
    return;
  const host = new URL(origin).hostname;
  // 及早提示常见本地地址。解析结果及完整地址范围仍由服务端校验。
  if (
    (!host.includes('.') && !host.startsWith('[')) ||
    /(?:^|\.)(?:localhost|local|internal|localdomain|home\.arpa)$/.test(host) ||
    /^(?:127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1?\]$)/.test(host)
  )
    return;
  return (
    origin.toLowerCase().replace(/:443$/, '') + path.replace(/\/$/, '').replace(/\/responses$/, '')
  );
}

type ModelKeyFieldProps = {
  inputRef: Ref<HTMLInputElement>;
  required: boolean;
  readOnly: boolean;
  reason: string | undefined;
  onKeyChange: (present: boolean) => void;
};

const validKey = /^[!-~]{0,4096}$/;

export function ModelKeyField({
  inputRef,
  required,
  readOnly,
  reason,
  onKeyChange,
}: ModelKeyFieldProps) {
  const [visible, setVisible] = useState(false);
  const [valid, setValid] = useState(false);
  return (
    <TextField
      type={visible ? 'text' : 'password'}
      isRequired={required}
      isReadOnly={readOnly}
      fullWidth
      autoComplete="off"
      {...(valid ? { isInvalid: false } : {})}
      onChange={(value) => {
        setValid(validKey.test(value) && value.length > 0);
        onKeyChange(value.length > 0);
      }}
      validate={(value) => validKey.test(value) || '请输入不含空格的 API Key，最多 4,096 个字符。'}
    >
      <Label>API Key</Label>
      <InputGroup fullWidth>
        <InputGroup.Input
          ref={inputRef}
          autoCapitalize="none"
          spellCheck={false}
          placeholder={required ? '输入 API Key' : '已保存，留空沿用'}
        />
        <InputGroup.Suffix className="pr-1">
          <Button
            type="button"
            size="sm"
            isIconOnly
            variant="ghost"
            onPress={() => setVisible(!visible)}
            aria-label={visible ? '隐藏 API Key' : '显示 API Key'}
          >
            {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </Button>
        </InputGroup.Suffix>
      </InputGroup>
      {reason && <Description>{reason}</Description>}
      <FieldError>
        {({ validationErrors, validationDetails }) =>
          validationDetails.valueMissing ? '请填写 API Key。' : validationErrors[0]
        }
      </FieldError>
    </TextField>
  );
}

type ModelAddressFieldProps = {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
};

export function ModelAddressField({ value, onChange, readOnly }: ModelAddressFieldProps) {
  const address = modelEndpoint(value.trim());
  return (
    <TextField
      name="baseUrl"
      type="url"
      isRequired
      isReadOnly={readOnly}
      fullWidth
      autoComplete="off"
      value={value}
      onChange={onChange}
      {...(address ? { isInvalid: false } : {})}
      validate={() => !!address || '请填写有效地址。'}
    >
      <Label>接口地址（Base URL）</Label>
      <Input spellCheck={false} autoCapitalize="none" placeholder="https://example.com/v1" />
      {address !== openAiUrl && <Description>服务需支持 OpenAI Responses API。</Description>}
      <FieldError>请填写公网 HTTPS 地址，不含用户名、参数或片段。</FieldError>
    </TextField>
  );
}
