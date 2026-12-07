import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { config } from './env';

function buildClientConfig(endpoint?: string) {
  return {
    region: config.awsRegion,
    credentials: {
      accessKeyId: config.awsAccessKeyId,
      secretAccessKey: config.awsSecretAccessKey,
    },
    ...(endpoint ? { endpoint } : {}),
  };
}

export const rawDynamoClient = new DynamoDBClient(buildClientConfig(config.dynamoEndpoint));

export const docClient = DynamoDBDocumentClient.from(rawDynamoClient, {
  marshallOptions: { removeUndefinedValues: true },
});

export const s3Client = new S3Client({
  ...buildClientConfig(config.s3Endpoint),
  forcePathStyle: true,
});
