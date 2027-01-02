import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { INestApplication } from '@nestjs/common';

export const loadSwagger = (app: INestApplication) => {
  const config = new DocumentBuilder()
    .setTitle('Postiz Swagger file')
    .setDescription('API description')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  // "Execute" acts with the visitor's session and asks for no confirmation,
  // and a link can open it on any operation, so only reads can be run here
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: { supportedSubmitMethods: ['get'] },
  });
};
